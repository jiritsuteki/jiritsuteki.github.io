import {
	BoxGeometry,
	BufferGeometry,
	Float32BufferAttribute,
	Matrix4,
	PlaneGeometry,
	Quaternion,
	Vector3
} from 'three';
import { displayColor } from '../color';
import { HUTS } from './layout';
import { paint, surface } from './materials';
import { LANTERN_COLOURS, PALETTE } from './palette';
import { heightAt } from './terrain';
import type { Billboard } from './water';

/**
 * Two small stone huts half hidden in rock niches (positions in `HUTS`): dark stone walls on
 * a darker footing, a dark wood gable roof with a mossy crest, a door, one small warm window,
 * and a lantern on a post beside each. Walls/roofs/posts are lit geometry (class rock, merged
 * with the rocks); lantern boxes and windows are warm emissive geometry (one merged draw).
 * Only the lantern and the window glow; their halos bleed into the fog (billboards drawn by
 * the water module).
 */

function prism(width: number, depth: number, height: number) {
	const w = width / 2;
	const d = depth / 2;
	// Gable roof: two sloped quads + two triangular ends, non-indexed.
	const p = [
		[-w, 0, -d],
		[0, height, -d],
		[0, height, d],
		[-w, 0, -d],
		[0, height, d],
		[-w, 0, d],
		[w, 0, d],
		[0, height, d],
		[0, height, -d],
		[w, 0, d],
		[0, height, -d],
		[w, 0, -d],
		[-w, 0, d],
		[0, height, d],
		[w, 0, d],
		[w, 0, -d],
		[0, height, -d],
		[-w, 0, -d]
	].flat();
	// The list above winds clockwise from outside: swap two corners of every triangle so the
	// roof faces outward (it was culled before, leaving the wall box's top showing).
	for (let t = 0; t < p.length; t += 9) {
		for (let k = 0; k < 3; k++) [p[t + 3 + k], p[t + 6 + k]] = [p[t + 6 + k], p[t + 3 + k]];
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(p, 3));
	geometry.computeVertexNormals();
	return geometry;
}

const hash = (n: number) => {
	const s = Math.sin(n * 57.31 + 3.7) * 43758.5453;
	return s - Math.floor(s);
};

export function createHuts() {
	const lit: BufferGeometry[] = [];
	const warm: BufferGeometry[] = [];
	const lanterns: Vector3[] = [];
	/** A point 0.45 in front of each window: its warm spill (uWindowPos). */
	const windows: Vector3[] = [];
	const halos: Billboard[] = [];
	const stone = displayColor('#1b1f26');
	const footing = displayColor('#0e1115');
	const roofTone = displayColor('#0f0c0a');
	const door = displayColor('#07080a');
	const post = displayColor('#120f0c');
	const moss = displayColor(PALETTE.emeraldDark);
	const m = new Matrix4();
	const q = new Quaternion();
	const up = new Vector3(0, 1, 0);
	const one = new Vector3(1, 1, 1);
	const solid = (g: BufferGeometry, rim = 0.25) => lit.push(surface(g, [0, rim]));

	HUTS.forEach((hut, i) => {
		const ground = heightAt(hut.x, hut.z);
		q.setFromAxisAngle(up, hut.angle);
		const place = (g: BufferGeometry, local: Vector3) => {
			g.applyMatrix4(m.compose(local, new Quaternion(), one));
			g.applyMatrix4(m.compose(new Vector3(hut.x, ground, hut.z), q, one));
			return g;
		};
		// Stone body (per-face tone variation) on a darker footing, sunk into the slope.
		const body = place(new BoxGeometry(1.8, 1.3, 1.5), new Vector3(0, 0.5, 0));
		solid(paint(body, (v) => stone.clone().multiplyScalar(0.8 + 0.4 * hash(i * 9 + (v >> 2)))));
		solid(paint(place(new BoxGeometry(1.96, 0.42, 1.66), new Vector3(0, 0.0, 0)), footing));
		// Roof with eaves, and a thin mossy crest (rock class, green-tinted) along the ridge.
		solid(paint(place(prism(2.3, 1.95, 0.9), new Vector3(0, 1.13, 0)), roofTone), 0.35);
		const crest = place(prism(0.5, 2.0, 0.14), new Vector3(0, 1.93, 0));
		lit.push(surface(paint(crest, moss.clone().multiplyScalar(0.6)), [0, 0.4]));
		// Door (front, +z local) and the warm window beside it.
		solid(paint(place(new PlaneGeometry(0.44, 0.78), new Vector3(-0.35, 0.29, 0.761)), door), 0.2);
		const windowAt = new Vector3(0.42, 0.66, 0.762);
		warm.push(
			paint(place(new PlaneGeometry(0.3, 0.24), windowAt.clone()), displayColor(PALETTE.amberDeep))
		);
		const windowWorld = windowAt.applyQuaternion(q).add(new Vector3(hut.x, ground, hut.z));
		windows.push(windowWorld.clone().add(new Vector3(0, -0.1, 0.45).applyQuaternion(q)));
		halos.push({
			centre: windowWorld.add(new Vector3(0, 0, 0.15).applyQuaternion(q)),
			size: 0.75,
			colour: displayColor(PALETTE.amberDeep),
			strength: 0.1,
			seed: i * 0.61 + 0.2,
			drift: 0
		});

		const colour = displayColor(LANTERN_COLOURS[i]);
		const ly = heightAt(hut.lantern.x, hut.lantern.z);
		const lamp = new Vector3(hut.lantern.x, ly + hut.lantern.height, hut.lantern.z);
		lanterns.push(lamp);
		const postGeometry = new BoxGeometry(0.09, 1.0, 0.09);
		postGeometry.translate(lamp.x, ly + 0.45, lamp.z);
		solid(paint(postGeometry, post), 0.3);
		const box = new BoxGeometry(0.22, 0.28, 0.22);
		box.translate(lamp.x, lamp.y, lamp.z);
		warm.push(paint(box, colour));
		halos.push({ centre: lamp, size: 1.25, colour, strength: 0.2, seed: i * 0.37, drift: 0 });
	});
	// The warm material shares the lit vertex shader, so warm geometry carries aSurf too.
	for (const g of warm) surface(g, [0, 0]);
	return { lit, warm, lanterns, windows, halos };
}
