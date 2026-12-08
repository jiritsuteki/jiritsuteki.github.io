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
import { LANTERN_COLOURS, paint } from './materials';
import { heightAt, VALLEY } from './terrain';
import type { Billboard } from './water';

/**
 * Two procedural hut silhouettes (box + gable roof prism) with a glowing window, and a lantern
 * on a post beside each. Walls/roofs/posts are lit geometry (one merged draw with the rocks);
 * lantern boxes and windows are warm-class emissive geometry (one merged draw). No real
 * lights: the lantern term lives in the shared shading.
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
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(p, 3));
	geometry.computeVertexNormals();
	return geometry;
}

export function createHuts() {
	const lit: BufferGeometry[] = [];
	const warm: BufferGeometry[] = [];
	const lanterns: Vector3[] = [];
	const halos: Billboard[] = [];
	const wood = displayColor('#3b2f24');
	const roofTone = displayColor('#28242b');
	const post = displayColor('#1b1712');
	const m = new Matrix4();
	const q = new Quaternion();
	const up = new Vector3(0, 1, 0);
	const one = new Vector3(1, 1, 1);

	VALLEY.huts.forEach((hut, i) => {
		const ground = heightAt(hut.x, hut.z);
		q.setFromAxisAngle(up, hut.angle);
		const place = (g: BufferGeometry, local: Vector3) => {
			g.applyMatrix4(m.compose(local, new Quaternion(), one));
			g.applyMatrix4(m.compose(new Vector3(hut.x, ground, hut.z), q, one));
			return g;
		};
		// Body sinks a little into the slope so no gap shows under it.
		lit.push(paint(place(new BoxGeometry(1.9, 1.35, 1.6), new Vector3(0, 0.5, 0)), wood));
		lit.push(paint(place(prism(2.3, 1.9, 0.95), new Vector3(0, 1.17, 0)), roofTone));
		// Window on the front face (+z local), slightly proud of the wall.
		const pane = place(new PlaneGeometry(0.42, 0.34), new Vector3(0.45, 0.62, 0.81));
		warm.push(paint(pane, displayColor('#c9852e')));

		const colour = displayColor(LANTERN_COLOURS[i]);
		const ly = heightAt(hut.lantern.x, hut.lantern.z);
		const lamp = new Vector3(hut.lantern.x, ly + 1.05, hut.lantern.z);
		lanterns.push(lamp);
		const postGeometry = new BoxGeometry(0.11, 1.0, 0.11);
		postGeometry.translate(lamp.x, ly + 0.45, lamp.z);
		lit.push(paint(postGeometry, post));
		const box = new BoxGeometry(0.3, 0.38, 0.3);
		box.translate(lamp.x, lamp.y, lamp.z);
		warm.push(paint(box, colour));
		halos.push({ centre: lamp, size: 1.25, colour, strength: 0.2, seed: i * 0.37, drift: 0 });
	});
	return { lit, warm, lanterns, halos };
}
