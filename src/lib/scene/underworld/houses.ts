import {
	BoxGeometry,
	BufferGeometry,
	CylinderGeometry,
	Float32BufferAttribute,
	Matrix4,
	PlaneGeometry,
	Quaternion,
	Vector3,
	Vector4,
	type Color
} from 'three';
import { displayColor } from '../color';
import { paint, surface } from './materials';
import { LANTERN_COLOURS, PALETTE } from './palette';
import { bridgeEndY, groundAt } from './terrain';
import type { Billboard } from './water';
import {
	ARCHES,
	BRIDGE,
	COLUMNS,
	DIM_HOUSES,
	hash2,
	rotate,
	STONE_TOP,
	STONES,
	STOPS,
	WAYSTONES,
	type StopSpec
} from './world-map';

/**
 * Structures of the valley (Phase 3A, replaces huts.ts): the lit Slat Graph house with its
 * veranda, two dark closed houses, the About signpost and the Halkbank notice board (no text on
 * any of them), the bridge, the stepping stones, broken arches, fallen columns and waystones.
 *
 * Walls, wood and stone are lit geometry (class rock: the ASCII pass gives them glyph texture);
 * lantern boxes and the one lit window are warm emissive geometry; waystone tips are a faint
 * sparkle-class glyph. Geometry is grouped per site so each site is its own (cullable) draw;
 * the 'heart' site merges with the heart's rocks. Lantern light: `lanterns[i]` = (x, y, z,
 * radius) where radius is the stop's `safeZone.radius` (the light ring IS the safe zone).
 */

export interface Site {
	key: string;
	lit: BufferGeometry[];
	warm: BufferGeometry[];
	glyph: BufferGeometry[];
}

const m = new Matrix4();
const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);
const Y = new Vector3(0, 1, 0);

function prism(width: number, depth: number, height: number) {
	const w = width / 2;
	const d = depth / 2;
	// Gable roof: two sloped quads + two triangular ends, non-indexed, outward winding.
	const p = [
		[-w, 0, -d],
		[0, height, d],
		[0, height, -d],
		[-w, 0, -d],
		[-w, 0, d],
		[0, height, d],
		[w, 0, d],
		[0, height, -d],
		[0, height, d],
		[w, 0, d],
		[w, 0, -d],
		[0, height, -d],
		[-w, 0, d],
		[w, 0, d],
		[0, height, d],
		[w, 0, -d],
		[-w, 0, -d],
		[0, height, -d]
	].flat();
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(p, 3));
	geometry.computeVertexNormals();
	return geometry;
}

const bx = new Vector3();
const bz = new Vector3();
const bd = new Vector3();

/**
 * A box beam between two points (posts, rails, planks, arms): length along a→b, `w` across it
 * horizontally, `h` in the remaining direction (thickness for flat-lying beams).
 */
function beam(a: Vector3, b: Vector3, w: number, h: number) {
	const g = new BoxGeometry(w, a.distanceTo(b), h);
	bd.copy(b).sub(a).normalize();
	bx.crossVectors(bd, Y);
	if (bx.lengthSq() < 1e-6) bx.set(1, 0, 0);
	bx.normalize();
	bz.crossVectors(bx, bd).normalize();
	m.makeBasis(bx, bd, bz).setPosition(a.clone().add(b).multiplyScalar(0.5));
	g.applyMatrix4(m);
	return g;
}

/** Places a local geometry on a structure at (x, ground, z) facing `angle`. */
function placer(x: number, y: number, z: number, angle: number) {
	const rot = new Quaternion().setFromAxisAngle(up, angle);
	const origin = new Vector3(x, y, z);
	return (g: BufferGeometry, local: Vector3 = new Vector3()) => {
		g.applyMatrix4(m.compose(local, new Quaternion(), one));
		g.applyMatrix4(m.compose(origin, rot, one));
		return g;
	};
}

const tone = (c: Color, k: number) => c.clone().multiplyScalar(k);

export function createStructures() {
	const sites = new Map<string, Site>();
	const site = (key: string) => {
		let s = sites.get(key);
		if (!s) sites.set(key, (s = { key, lit: [], warm: [], glyph: [] }));
		return s;
	};
	const lanterns: Vector4[] = [];
	const windows: Vector3[] = [];
	const halos: Billboard[] = [];
	const stone = displayColor('#1b1f26');
	const ruin = displayColor('#262b33');
	const footing = displayColor('#0e1115');
	const roofTone = displayColor('#0f0c0a');
	const door = displayColor('#07080a');
	const wood = displayColor('#1a130d');
	const plank = displayColor('#221911');
	const moss = displayColor(PALETTE.emeraldDark);
	const solid = (s: Site, g: BufferGeometry, colour: Color, rim = 0.25) =>
		s.lit.push(surface(paint(g, colour), [0, rim]));

	/** Lantern box + light + halos (the light's ring radius = the stop's safe zone radius). */
	function lantern(s: Site, at: Vector3, radius: number, colourHex: string, seed: number) {
		const colour = displayColor(colourHex);
		const box = new BoxGeometry(0.22, 0.28, 0.22);
		box.translate(at.x, at.y, at.z);
		s.warm.push(surface(paint(box, colour), [0, 0]));
		lanterns.push(new Vector4(at.x, at.y, at.z, radius));
		halos.push({ centre: at.clone(), size: 1.25, colour, strength: 0.2, seed, drift: 0 });
	}

	/** Stone house (Phase 2.5 hut design): lit window + lantern only on the Slat Graph house. */
	function house(key: string, x: number, z: number, angle: number, index: number, lit: boolean) {
		const s = site(key);
		const ground = groundAt(x, z);
		const place = placer(x, ground, z, angle);
		const body = place(new BoxGeometry(1.8, 1.3, 1.5), new Vector3(0, 0.5, 0));
		solid(s, body, tone(stone, 0.8 + 0.4 * hash2(index, 1)));
		solid(s, place(new BoxGeometry(1.96, 0.42, 1.66), new Vector3(0, 0, 0)), footing);
		solid(s, place(prism(2.3, 1.95, 0.9), new Vector3(0, 1.13, 0)), roofTone, 0.35);
		const crest = place(prism(0.5, 2.0, 0.14), new Vector3(0, 1.93, 0));
		s.lit.push(surface(paint(crest, tone(moss, 0.6)), [0, 0.4]));
		solid(s, place(new PlaneGeometry(0.44, 0.78), new Vector3(-0.35, 0.29, 0.761)), door, 0.2);
		const windowAt = new Vector3(0.42, 0.66, 0.762);
		const pane = place(new PlaneGeometry(0.3, 0.24), windowAt.clone());
		if (!lit) {
			// Dark, shuttered window.
			solid(s, pane, door, 0.15);
			return ground;
		}
		s.warm.push(surface(paint(pane, displayColor(PALETTE.amberDeep)), [0, 0]));
		const rot = new Quaternion().setFromAxisAngle(up, angle);
		const windowWorld = windowAt.applyQuaternion(rot).add(new Vector3(x, ground, z));
		windows.push(windowWorld.clone().add(new Vector3(0, -0.1, 0.45).applyQuaternion(rot)));
		halos.push({
			centre: windowWorld.add(new Vector3(0, 0, 0.15).applyQuaternion(rot)),
			size: 0.75,
			colour: displayColor(PALETTE.amberDeep),
			strength: 0.1,
			seed: index * 0.61 + 0.2,
			drift: 0
		});
		return ground;
	}

	/** Slat Graph: the lit house plus a small wooden veranda on posts toward the water. */
	function slatGraph(stop: StopSpec) {
		const s = site('heart');
		const ground = house('heart', stop.x, stop.z, stop.angle, 1, true);
		const deckY = ground + 0.18;
		const world = (lx: number, lz: number, y: number) => {
			const [ox, oz] = rotate(lx, lz, stop.angle);
			return new Vector3(stop.x + ox, y, stop.z + oz);
		};
		// Planks across the deck (0.75 … 1.75 in front of the wall), each its own tone.
		for (let i = 0; i < 7; i++) {
			const lz = 0.8 + i * 0.14;
			s.lit.push(
				surface(
					paint(
						beam(world(-1.05, lz, deckY), world(1.05, lz, deckY), 0.12, 0.05),
						tone(plank, 0.85 + 0.3 * hash2(i, 4))
					),
					[0, 0.3]
				)
			);
		}
		// Posts down to the (sloping) ground, a low side rail, the front-left post holds the lantern.
		for (const [lx, lz] of [
			[-1.0, 1.72],
			[1.0, 1.72],
			[-1.0, 0.8],
			[1.0, 0.8]
		]) {
			const top = world(lx, lz, deckY + (lz > 1 && lx < 0 ? stop.lantern.height + 0.12 : 0.45));
			const [gx, gz] = [top.x, top.z];
			solid(s, beam(new Vector3(gx, groundAt(gx, gz) - 0.1, gz), top, 0.08, 0.08), wood, 0.3);
		}
		for (const lx of [-1.0, 1.0]) {
			solid(
				s,
				beam(world(lx, 0.8, deckY + 0.42), world(lx, 1.72, deckY + 0.42), 0.05, 0.05),
				wood,
				0.3
			);
		}
		const lamp = new Vector3(stop.lantern.x, deckY + stop.lantern.height, stop.lantern.z);
		lantern(s, lamp, stop.safeZone.radius, LANTERN_COLOURS[0], 0.11);
	}

	/** About: one post, a blank board and an arm holding the lantern. */
	function signpost(stop: StopSpec) {
		const s = site('heart');
		const ground = groundAt(stop.x, stop.z);
		const place = placer(stop.x, ground, stop.z, stop.angle);
		solid(s, place(new BoxGeometry(0.12, 1.8, 0.12), new Vector3(0, 0.82, 0)), wood, 0.3);
		solid(s, place(new BoxGeometry(0.95, 0.34, 0.06), new Vector3(-0.18, 1.18, 0.07)), plank, 0.35);
		solid(
			s,
			place(new BoxGeometry(0.7, 0.22, 0.06), new Vector3(0.12, 0.78, 0.07)),
			tone(plank, 0.85),
			0.35
		);
		const lampY = groundAt(stop.lantern.x, stop.lantern.z) + stop.lantern.height;
		const top = new Vector3(stop.x, ground + 1.66, stop.z);
		const hook = new Vector3(stop.lantern.x, ground + 1.66, stop.lantern.z);
		solid(s, beam(top, hook, 0.05, 0.05), wood, 0.3);
		solid(s, beam(hook, new Vector3(hook.x, lampY + 0.14, hook.z), 0.02, 0.02), wood, 0.2);
		lantern(
			s,
			new Vector3(stop.lantern.x, lampY, stop.lantern.z),
			stop.safeZone.radius,
			LANTERN_COLOURS[1],
			0.37
		);
	}

	/** Halkbank: a blank notice board on two posts under a little roof, lantern on an arm. */
	function noticeBoard(stop: StopSpec) {
		const s = site('bridge');
		const ground = groundAt(stop.x, stop.z);
		const place = placer(stop.x, ground, stop.z, stop.angle);
		for (const lx of [-0.8, 0.8]) {
			solid(s, place(new BoxGeometry(0.12, 1.85, 0.12), new Vector3(lx, 0.85, 0)), wood, 0.3);
		}
		solid(s, place(new BoxGeometry(1.6, 0.85, 0.07), new Vector3(0, 1.02, 0.02)), plank, 0.35);
		solid(s, place(new BoxGeometry(1.7, 0.06, 0.12), new Vector3(0, 0.58, 0.04)), wood, 0.3);
		solid(s, place(prism(1.95, 0.42, 0.24), new Vector3(0, 1.74, 0)), roofTone, 0.35);
		const lampY = groundAt(stop.lantern.x, stop.lantern.z) + stop.lantern.height;
		const [px, pz] = rotate(0.8, 0, stop.angle);
		const post = new Vector3(stop.x + px, ground + 1.62, stop.z + pz);
		const hook = new Vector3(stop.lantern.x, ground + 1.62, stop.lantern.z);
		solid(s, beam(post, hook, 0.05, 0.05), wood, 0.3);
		solid(s, beam(hook, new Vector3(hook.x, lampY + 0.14, hook.z), 0.02, 0.02), wood, 0.2);
		lantern(
			s,
			new Vector3(stop.lantern.x, lampY, stop.lantern.z),
			stop.safeZone.radius,
			LANTERN_COLOURS[2],
			0.71
		);
	}

	function bridge() {
		const s = site('bridge');
		const [ax, az] = BRIDGE.a;
		const [bx, bz] = BRIDGE.b;
		const len = Math.hypot(bx - ax, bz - az);
		const ux = (bx - ax) / len;
		const uz = (bz - az) / len;
		const ya = bridgeEndY(0);
		const yb = bridgeEndY(1);
		const point = (t: number, across: number, lift = 0) =>
			new Vector3(
				ax + ux * len * t - uz * across,
				ya + (yb - ya) * t + BRIDGE.rise * Math.sin(Math.PI * t) + lift,
				az + uz * len * t + ux * across
			);
		const segs = 9;
		for (let i = 0; i < segs; i++) {
			const t0 = i / segs;
			const t1 = (i + 1) / segs;
			// Deck board under the walking surface (its top ≈ heightAt on the deck).
			solid(
				s,
				beam(point(t0, 0, -0.06), point(t1, 0, -0.06), BRIDGE.width, 0.1),
				tone(plank, 0.85 + 0.3 * hash2(i, 2)),
				0.3
			);
			for (const side of [-1, 1]) {
				const off = side * (BRIDGE.width / 2 + 0.05);
				solid(s, beam(point(t0, off, 0.72), point(t1, off, 0.72), 0.06, 0.06), wood, 0.35);
			}
		}
		for (let i = 0; i <= 4; i++) {
			const t = i / 4;
			for (const side of [-1, 1]) {
				const p = point(t, side * (BRIDGE.width / 2 + 0.05), 0.76);
				const foot = new Vector3(p.x, Math.min(groundAt(p.x, p.z), p.y - 0.8) - 0.1, p.z);
				solid(s, beam(foot, p, 0.09, 0.09), wood, 0.3);
			}
		}
	}

	function steppingStones() {
		const s = site('stones');
		STONES.forEach((st, i) => {
			const bed = groundAt(st.x, st.z);
			const h = STONE_TOP - bed + 0.05;
			const g = new CylinderGeometry(st.r * 0.92, st.r, h, 9);
			g.rotateY(hash2(i, 9) * 3);
			g.translate(st.x, bed + h / 2 - 0.05, st.z);
			solid(s, g, tone(ruin, 0.9 + 0.2 * hash2(i, 3)), 0.6);
		});
	}

	function arches() {
		ARCHES.forEach((a, i) => {
			const s = site(`arch-${i}`);
			const ground = groundAt(a.x, a.z);
			const place = placer(a.x, ground, a.z, a.angle);
			const half = a.span / 2;
			const tall = 2.7;
			const short = 1.5 + 0.4 * hash2(i, 1);
			solid(
				s,
				place(new BoxGeometry(0.56, tall, 0.56), new Vector3(-half, tall / 2 - 0.1, 0)),
				ruin,
				0.7
			);
			solid(
				s,
				place(new BoxGeometry(0.56, short, 0.56), new Vector3(half, short / 2 - 0.1, 0)),
				tone(ruin, 0.9),
				0.7
			);
			// Voussoirs from the tall pillar's top, broken off a little past the crown.
			const r = half;
			for (let k = 0; k < 5; k++) {
				const a0 = Math.PI - (k / 8) * Math.PI;
				const a1 = Math.PI - ((k + 1) / 8) * Math.PI;
				const p0 = new Vector3(Math.cos(a0) * r, tall - 0.1 + Math.sin(a0) * r * 0.75, 0);
				const p1 = new Vector3(Math.cos(a1) * r, tall - 0.1 + Math.sin(a1) * r * 0.75, 0);
				solid(s, place(beam(p0, p1, 0.42, 0.5)), tone(ruin, 0.85 + 0.25 * hash2(i, k)), 0.75);
			}
			// Fallen blocks at the short pillar's foot.
			for (let k = 0; k < 3; k++) {
				const b = new BoxGeometry(0.42, 0.3, 0.5);
				b.rotateY(hash2(k, i) * 3);
				solid(
					s,
					place(b, new Vector3(half + 0.5 + k * 0.32, 0.1, 0.4 - k * 0.45)),
					tone(ruin, 0.8),
					0.7
				);
			}
		});
	}

	function columns() {
		COLUMNS.forEach((c, i) => {
			const s = site(`column-${i}`);
			const ground = groundAt(c.x, c.z);
			const place = placer(c.x, ground, c.z, c.angle);
			const shaft = new CylinderGeometry(0.27, 0.3, c.length, 9);
			shaft.rotateZ(Math.PI / 2);
			solid(s, place(shaft, new Vector3(0, 0.22, 0)), ruin, 0.7);
			solid(
				s,
				place(new BoxGeometry(0.7, 0.5, 0.7), new Vector3(c.length / 2 + 0.45, 0.2, 0.1)),
				tone(ruin, 0.85),
				0.7
			);
		});
	}

	function waystones() {
		WAYSTONES.forEach((w, i) => {
			const s = site(`waystone-${i}`);
			const target = STOPS.find((stop) => stop.id === w.toward);
			const toward = target ? Math.atan2(target.lantern.x - w.x, target.lantern.z - w.z) : 0;
			const ground = groundAt(w.x, w.z);
			const place = placer(w.x, ground, w.z, toward);
			const slab = new BoxGeometry(0.42, 1.15, 0.24);
			// Leans its top toward the stop it points to.
			slab.translate(0, 0.5, 0);
			slab.rotateX(0.14);
			solid(s, place(slab), ruin, 0.75);
			const tip = new BoxGeometry(0.1, 0.1, 0.1);
			s.glyph.push(
				surface(paint(place(tip, new Vector3(0, 1.13, 0.2)), displayColor('#7f95ad')), [0, 0])
			);
		});
	}

	for (const stop of STOPS) {
		if (stop.id === 'slat-graph') slatGraph(stop);
		else if (stop.id === 'about') signpost(stop);
		else noticeBoard(stop);
	}
	DIM_HOUSES.forEach((h, i) =>
		house(h.id === 'hut-a' ? 'heart' : `house-${h.id}`, h.x, h.z, h.angle, i + 2, false)
	);
	bridge();
	steppingStones();
	arches();
	columns();
	waystones();
	return { sites: [...sites.values()], lanterns, windows, halos };
}
