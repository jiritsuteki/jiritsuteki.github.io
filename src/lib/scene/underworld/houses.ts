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
import { paint, surface, type LanternLight } from './materials';
import { LANTERN_COLOURS, PALETTE } from './palette';
import { discoveryLegs, nextStopNear, routeHeading, type Leg } from './path-graph';
import { bridgeEndY, groundAt } from './terrain';
import { STOPS, VILLAGE } from './village';
import type { Billboard } from './water';
import {
	ARCHES,
	BRIDGE,
	COLUMNS,
	hash2,
	rotate,
	STONE_TOP,
	STONES,
	WAYSTONES,
	type StopSpec
} from './world-map';

/**
 * Structures of the valley (Phase 3A, enriched in Phase 3B, all procedural): the waterfall
 * shelter (the landing frame's lit building), the project village (lit and dim houses from
 * `village.ts`), the About signpost and the Halkbank notice board (no
 * text on any of them), the bridge, the stepping stones, broken arches, fallen columns and
 * waystones. Silhouettes carry the detail (the ASCII pass swallows texture): overhanging roofs,
 * beam ends, chimneys, porch steps, window frames, hanging lanterns, single bridge planks and
 * rails, ruins built from cut blocks. Sign arms and waystones point along the shortest path to
 * the next stop in discovery order (`path-graph.ts`), never by a hand-written angle.
 *
 * Walls, wood and stone are lit geometry (class rock: the ASCII pass gives them glyph texture);
 * lantern boxes and lit windows are warm emissive geometry; waystone tips are a faint
 * sparkle-class glyph. Geometry is grouped per site so each site is its own (cullable) draw;
 * the 'heart' site merges with the heart's rocks. `lanterns` carry each light's ring radius =
 * the stop's `safeZone.radius` (the light ring IS the safe zone) and its colour.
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

export function prism(width: number, depth: number, height: number) {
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

/** A box whose top slopes from `back` (−z) to `front` (+z) height: walls under a shed roof. */
function wedge(width: number, depth: number, back: number, front: number) {
	const g = new BoxGeometry(width, 1, depth);
	const pos = g.attributes.position;
	for (let i = 0; i < pos.count; i++) {
		const t = (pos.getZ(i) + depth / 2) / depth;
		pos.setY(i, pos.getY(i) > 0 ? back + (front - back) * t : 0);
	}
	g.computeVertexNormals();
	return g;
}

const bx = new Vector3();
const bz = new Vector3();
const bd = new Vector3();

/**
 * A box beam between two points (posts, rails, planks, arms): length along a→b, `w` across it
 * horizontally, `h` in the remaining direction (thickness for flat-lying beams).
 */
export function beam(a: Vector3, b: Vector3, w: number, h: number) {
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
export function placer(x: number, y: number, z: number, angle: number) {
	const rot = new Quaternion().setFromAxisAngle(up, angle);
	const origin = new Vector3(x, y, z);
	return (g: BufferGeometry, local: Vector3 = new Vector3()) => {
		g.applyMatrix4(m.compose(local, new Quaternion(), one));
		g.applyMatrix4(m.compose(origin, rot, one));
		return g;
	};
}

export const tone = (c: Color, k: number) => c.clone().multiplyScalar(k);

/** A box turned about y then tilted about z (local, before `placer`). */
function block(w: number, h: number, d: number, yaw = 0, roll = 0) {
	const g = new BoxGeometry(w, h, d);
	if (roll) g.rotateZ(roll);
	if (yaw) g.rotateY(yaw);
	return g;
}

export function createStructures() {
	const sites = new Map<string, Site>();
	const site = (key: string) => {
		let s = sites.get(key);
		if (!s) sites.set(key, (s = { key, lit: [], warm: [], glyph: [] }));
		return s;
	};
	const lanterns: LanternLight[] = [];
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
	const iron = displayColor('#15171b');
	const solid = (s: Site, g: BufferGeometry, colour: Color, rim = 0.25) =>
		s.lit.push(surface(paint(g, colour), [0, rim]));
	const legs: Leg[] = discoveryLegs(STOPS);
	const nextOf = (stop: StopSpec) => STOPS.find((other) => other.order > stop.order) ?? null;

	/** Lantern box + light + halos (the light's ring radius = the stop's safe zone radius). */
	function lantern(s: Site, at: Vector3, radius: number, colourHex: string, seed: number) {
		const colour = displayColor(colourHex);
		const box = new BoxGeometry(0.22, 0.28, 0.22);
		box.translate(at.x, at.y, at.z);
		s.warm.push(surface(paint(box, colour), [0, 0]));
		// A small iron cap over the glass.
		const cap = new BoxGeometry(0.28, 0.05, 0.28);
		cap.translate(at.x, at.y + 0.165, at.z);
		solid(s, cap, iron, 0.3);
		lanterns.push({ pos: new Vector4(at.x, at.y, at.z, radius), colour });
		halos.push({ centre: at.clone(), size: 1.25, colour, strength: 0.2, seed, drift: 0 });
	}

	/** Two short chain links from a hook down to the lantern's cap (a slight zigzag). */
	function chain(s: Site, hook: Vector3, lampY: number) {
		const mid = new Vector3(hook.x + 0.025, (hook.y + lampY + 0.19) / 2, hook.z);
		solid(s, beam(hook, mid, 0.022, 0.022), iron, 0.2);
		solid(s, beam(mid, new Vector3(hook.x, lampY + 0.19, hook.z), 0.022, 0.022), iron, 0.2);
	}

	/** A pointing finger board (arrow plank) at `at`, along world heading `heading`. */
	function fingerpost(s: Site, at: Vector3, heading: number, length = 0.62) {
		const board = new BoxGeometry(0.05, 0.13, length);
		board.translate(0, 0, length / 2 + 0.05);
		const tip = new BoxGeometry(0.05, 0.092, 0.092);
		tip.rotateX(Math.PI / 4);
		tip.translate(0, 0, length + 0.05);
		for (const g of [board, tip]) {
			g.rotateY(heading);
			g.translate(at.x, at.y, at.z);
			solid(s, g, tone(plank, 1.15), 0.4);
		}
	}

	/** Window frame and cross bars around a pane centred at local `at` (front face, +z). */
	function windowFrame(s: Site, place: ReturnType<typeof placer>, at: Vector3) {
		const z = at.z + 0.02;
		for (const dy of [-0.15, 0.15]) {
			solid(
				s,
				place(new BoxGeometry(0.4, 0.045, 0.05), new Vector3(at.x, at.y + dy, z)),
				wood,
				0.3
			);
		}
		for (const dx of [-0.18, 0.18]) {
			solid(
				s,
				place(new BoxGeometry(0.045, 0.34, 0.05), new Vector3(at.x + dx, at.y, z)),
				wood,
				0.3
			);
		}
		solid(s, place(new BoxGeometry(0.025, 0.26, 0.04), new Vector3(at.x, at.y, z)), wood, 0.2);
		solid(s, place(new BoxGeometry(0.32, 0.025, 0.04), new Vector3(at.x, at.y, z)), wood, 0.2);
		// Sill.
		solid(
			s,
			place(new BoxGeometry(0.46, 0.05, 0.12), new Vector3(at.x, at.y - 0.19, z)),
			stone,
			0.4
		);
	}

	/** The lit window pane, its spill light and halo (world from the house frame). */
	function litWindow(
		s: Site,
		place: ReturnType<typeof placer>,
		local: Vector3,
		frame: { x: number; y: number; z: number; angle: number },
		seed: number
	) {
		const pane = place(new PlaneGeometry(0.3, 0.24), local.clone());
		s.warm.push(surface(paint(pane, displayColor(PALETTE.amberDeep)), [0, 0]));
		const rot = new Quaternion().setFromAxisAngle(up, frame.angle);
		const world = local
			.clone()
			.applyQuaternion(rot)
			.add(new Vector3(frame.x, frame.y, frame.z));
		windows.push(world.clone().add(new Vector3(0, -0.1, 0.45).applyQuaternion(rot)));
		halos.push({
			centre: world.add(new Vector3(0, 0, 0.15).applyQuaternion(rot)),
			size: 0.75,
			colour: displayColor(PALETTE.amberDeep),
			strength: 0.1,
			seed,
			drift: 0
		});
	}

	/**
	 * Stone house: footing, walls, a gable roof with deep eaves, ridge and purlin ends sticking
	 * out of the gables, a leaning stone chimney, porch steps, a framed window. Lit houses get a
	 * warm window and a lantern hanging from a post at `lamp` (world xz, height above ground).
	 */
	function house(
		key: string,
		x: number,
		z: number,
		angle: number,
		index: number,
		lamp: { x: number; z: number; height: number; radius: number; colour: string } | null
	) {
		const s = site(key);
		const ground = groundAt(x, z);
		const place = placer(x, ground, z, angle);
		const v = (lx: number, ly: number, lz: number) => new Vector3(lx, ly, lz);
		solid(
			s,
			place(new BoxGeometry(1.8, 1.3, 1.5), v(0, 0.5, 0)),
			tone(stone, 0.8 + 0.4 * hash2(index, 1))
		);
		solid(s, place(new BoxGeometry(1.96, 0.42, 1.66), v(0, 0, 0)), footing);
		// Roof: deep eaves on all sides, a mossy crest on the ridge.
		solid(s, place(prism(2.5, 2.2, 0.95), v(0, 1.1, 0)), roofTone, 0.35);
		const crest = place(prism(0.5, 2.25, 0.14), v(0, 1.98, 0));
		s.lit.push(surface(paint(crest, tone(moss, 0.6)), [0, 0.4]));
		// Ridge beam and two purlins poking out of both gables.
		solid(s, place(beam(v(0, 2.03, -1.32), v(0, 2.03, 1.32), 0.1, 0.1)), wood, 0.45);
		for (const side of [-1, 1]) {
			solid(
				s,
				place(beam(v(side * 0.68, 1.52, -1.28), v(side * 0.68, 1.52, 1.28), 0.08, 0.08)),
				wood,
				0.4
			);
		}
		// Chimney: stacked stone, leaning a touch, with a cap.
		const lean = (hash2(index, 7) - 0.5) * 0.12;
		const cx = hash2(index, 5) < 0.5 ? -0.55 : 0.55;
		solid(s, place(block(0.32, 1.05, 0.32, 0, lean), v(cx, 1.78, -0.42)), tone(stone, 1.15), 0.6);
		solid(
			s,
			place(block(0.4, 0.08, 0.4, 0.2, lean), v(cx + lean * 0.5, 2.33, -0.42)),
			footing,
			0.5
		);
		// Door and three porch steps down from it.
		solid(s, place(new PlaneGeometry(0.44, 0.78), v(-0.35, 0.29, 0.761)), door, 0.2);
		for (let k = 0; k < 3; k++) {
			solid(
				s,
				place(
					new BoxGeometry(0.74 + k * 0.1, 0.12, 0.26),
					v(-0.35, 0.2 - k * 0.09, 0.88 + k * 0.2)
				),
				tone(stone, 1.05 - k * 0.1),
				0.5
			);
		}
		const windowAt = v(0.42, 0.66, 0.762);
		windowFrame(s, place, windowAt);
		if (!lamp) {
			// Dark, shuttered window.
			solid(s, place(new PlaneGeometry(0.3, 0.24), windowAt.clone()), door, 0.15);
			return ground;
		}
		litWindow(s, place, windowAt, { x, y: ground, z, angle }, index * 0.61 + 0.2);
		// Lantern post beside the lantern, an arm out over it and a short chain.
		const lampY = groundAt(lamp.x, lamp.z) + lamp.height;
		const [px, pz] = rotate(0.26, -0.06, angle);
		const foot = new Vector3(lamp.x + px, groundAt(lamp.x + px, lamp.z + pz) - 0.1, lamp.z + pz);
		const top = new Vector3(foot.x, lampY + 0.5, foot.z);
		solid(s, beam(foot, top, 0.09, 0.09), wood, 0.35);
		const hook = new Vector3(lamp.x, lampY + 0.44, lamp.z);
		solid(s, beam(new Vector3(top.x, top.y - 0.06, top.z), hook, 0.05, 0.05), wood, 0.3);
		chain(s, hook, lampY);
		lantern(s, new Vector3(lamp.x, lampY, lamp.z), lamp.radius, lamp.colour, 0.11 + index * 0.17);
		return ground;
	}

	/**
	 * The waterfall shelter (the landing frame's lit building, same place and light): low stone
	 * walls under a single sloping roof, a porch roof on posts over the small wooden deck toward
	 * the water, the lantern on the front-left post, a log pile and a stump seat beside it.
	 */
	function shelter(stop: StopSpec) {
		const s = site('heart');
		const ground = groundAt(stop.x, stop.z);
		const place = placer(stop.x, ground, stop.z, stop.angle);
		const v = (lx: number, ly: number, lz: number) => new Vector3(lx, ly, lz);
		const deckY = ground + 0.18;
		const world = (lx: number, lz: number, y: number) => {
			const [ox, oz] = rotate(lx, lz, stop.angle);
			return new Vector3(stop.x + ox, y, stop.z + oz);
		};
		// Stone walls, higher at the back (against the slope), and the footing.
		solid(s, place(wedge(1.8, 1.5, 2.0, 1.5), v(0, -0.1, 0)), tone(stone, 0.95));
		solid(s, place(new BoxGeometry(1.96, 0.42, 1.66), v(0, 0, 0)), footing);
		// One long shed roof from the high back over the whole porch, a mossy back edge.
		const back = v(0, 2.02, -1.08);
		const front = v(0, 1.36, 2.02);
		solid(s, place(beam(back, front, 2.3, 0.11)), roofTone, 0.4);
		const crest = place(new BoxGeometry(2.36, 0.1, 0.24), v(0, 2.07, -1.04));
		s.lit.push(surface(paint(crest, tone(moss, 0.6)), [0, 0.4]));
		// Timber band under the eave on the front wall, rafter ends along it.
		solid(s, place(new BoxGeometry(1.86, 0.16, 0.08), v(0, 1.48, 0.77)), wood, 0.4);
		for (const lx of [-0.95, -0.32, 0.32, 0.95]) {
			solid(s, place(beam(v(lx, 1.62, 0.5), v(lx, 1.5, 1.05), 0.07, 0.07)), wood, 0.45);
		}
		solid(s, place(new PlaneGeometry(0.44, 0.78), v(-0.35, 0.29, 0.761)), door, 0.2);
		const windowAt = v(0.42, 0.66, 0.762);
		windowFrame(s, place, windowAt);
		litWindow(s, place, windowAt, { x: stop.x, y: ground, z: stop.z, angle: stop.angle }, 0.81);
		// Porch deck planks (0.75 … 1.75 in front of the wall), each its own tone.
		for (let i = 0; i < 7; i++) {
			const lz = 0.8 + i * 0.14;
			solid(
				s,
				beam(
					world(-1.05, lz, deckY),
					world(1.05 + (hash2(i, 8) - 0.5) * 0.08, lz, deckY),
					0.12,
					0.05
				),
				tone(plank, 0.85 + 0.3 * hash2(i, 4)),
				0.3
			);
		}
		// Front posts carry the roof's porch end; back posts the low side rails. The front-left
		// post stands a little in from the lantern, which hangs beside it (same light as 3A).
		const roofAt = (lz: number) =>
			ground + back.y + ((front.y - back.y) * (lz - back.z)) / (front.z - back.z) - 0.06;
		for (const [lx, lz] of [
			[-0.78, 1.72],
			[1.0, 1.72],
			[-1.0, 0.8],
			[1.0, 0.8]
		]) {
			const top = world(lx, lz, lz > 1 ? roofAt(lz) : deckY + 0.45);
			const foot = new Vector3(top.x, groundAt(top.x, top.z) - 0.1, top.z);
			solid(s, beam(foot, top, 0.08, 0.08), wood, 0.3);
		}
		for (const lx of [-1.0, 1.0]) {
			solid(
				s,
				beam(world(lx, 0.8, deckY + 0.42), world(lx, 1.72, deckY + 0.42), 0.05, 0.05),
				wood,
				0.3
			);
		}
		const beamY = roofAt(1.72) - 0.05;
		solid(s, beam(world(-1.1, 1.72, beamY), world(1.1, 1.72, beamY), 0.07, 0.07), wood, 0.4);
		const lamp = new Vector3(
			stop.lantern?.x ?? stop.x,
			deckY + (stop.lantern?.height ?? 0.95),
			stop.lantern?.z ?? stop.z
		);
		const hook = world(-0.78, 1.72, lamp.y + 0.2);
		const hookOut = new Vector3(lamp.x, hook.y, lamp.z);
		solid(s, beam(hook, hookOut, 0.04, 0.04), iron, 0.3);
		lantern(s, lamp, stop.safeZone.radius, LANTERN_COLOURS[0], 0.11);
		// Log pile against the right wall, a stump seat by the porch.
		for (let row = 0; row < 3; row++) {
			for (let k = 0; k < 3 - row; k++) {
				const log = new CylinderGeometry(0.075, 0.075, 0.72, 6);
				log.rotateX(Math.PI / 2);
				const lx = 1.17 + (hash2(row, k) - 0.5) * 0.04;
				solid(
					s,
					place(log, v(lx, 0.08 + row * 0.13, -0.4 + (k + row * 0.5) * 0.15)),
					tone(wood, 1.3),
					0.5
				);
			}
		}
		solid(
			s,
			place(new CylinderGeometry(0.17, 0.2, 0.32, 7), v(-1.45, 0.12, 1.25)),
			tone(wood, 1.1),
			0.45
		);
	}

	/** About: a leaning post, a framed blank board, an arm with a hanging lantern, a finger. */
	function signpost(stop: StopSpec) {
		const s = site('heart');
		const ground = groundAt(stop.x, stop.z);
		const place = placer(stop.x, ground, stop.z, stop.angle);
		solid(s, place(block(0.12, 1.8, 0.12, 0, 0.05), new Vector3(0, 0.82, 0)), wood, 0.3);
		solid(s, place(new BoxGeometry(0.95, 0.34, 0.06), new Vector3(-0.18, 1.18, 0.07)), plank, 0.35);
		for (const dy of [-0.18, 0.18]) {
			solid(
				s,
				place(new BoxGeometry(1.0, 0.04, 0.08), new Vector3(-0.18, 1.18 + dy, 0.08)),
				wood,
				0.45
			);
		}
		solid(
			s,
			place(new BoxGeometry(0.7, 0.22, 0.06), new Vector3(0.12, 0.78, 0.07)),
			tone(plank, 0.85),
			0.35
		);
		const lampY =
			groundAt(stop.lantern?.x ?? stop.x, stop.lantern?.z ?? stop.z) +
			(stop.lantern?.height ?? 1.4);
		const top = new Vector3(stop.x, ground + 1.66, stop.z);
		const hook = new Vector3(stop.lantern?.x ?? stop.x, ground + 1.66, stop.lantern?.z ?? stop.z);
		solid(s, beam(top, hook, 0.05, 0.05), wood, 0.3);
		chain(s, new Vector3(hook.x, hook.y - 0.03, hook.z), lampY);
		lantern(s, new Vector3(hook.x, lampY, hook.z), stop.safeZone.radius, LANTERN_COLOURS[1], 0.37);
		const next = nextOf(stop);
		if (next) {
			const heading = routeHeading([stop.x, stop.z], next.interact.point);
			fingerpost(s, new Vector3(stop.x, ground + 1.5, stop.z), heading);
		}
	}

	/** Halkbank: a framed blank notice board on two posts under a little roof, a lantern on an
	 * arm, and a finger on the ridge pointing on toward the next stop. */
	function noticeBoard(stop: StopSpec) {
		const s = site('bridge');
		const ground = groundAt(stop.x, stop.z);
		const place = placer(stop.x, ground, stop.z, stop.angle);
		for (const lx of [-0.8, 0.8]) {
			solid(s, place(block(0.12, 1.85, 0.12, 0, lx * 0.04), new Vector3(lx, 0.85, 0)), wood, 0.3);
		}
		solid(s, place(new BoxGeometry(1.6, 0.85, 0.07), new Vector3(0, 1.02, 0.02)), plank, 0.35);
		// Edge battens round the board.
		for (const dy of [-0.44, 0.44]) {
			solid(
				s,
				place(new BoxGeometry(1.68, 0.05, 0.1), new Vector3(0, 1.02 + dy, 0.04)),
				wood,
				0.45
			);
		}
		for (const dx of [-0.82, 0.82]) {
			solid(s, place(new BoxGeometry(0.05, 0.9, 0.1), new Vector3(dx, 1.02, 0.04)), wood, 0.45);
		}
		solid(s, place(new BoxGeometry(1.7, 0.06, 0.12), new Vector3(0, 0.58, 0.04)), wood, 0.3);
		solid(s, place(prism(1.95, 0.42, 0.24), new Vector3(0, 1.74, 0)), roofTone, 0.35);
		const lampY =
			groundAt(stop.lantern?.x ?? stop.x, stop.lantern?.z ?? stop.z) +
			(stop.lantern?.height ?? 1.4);
		const [px, pz] = rotate(0.8, 0, stop.angle);
		const post = new Vector3(stop.x + px, ground + 1.62, stop.z + pz);
		const hook = new Vector3(stop.lantern?.x ?? stop.x, ground + 1.62, stop.lantern?.z ?? stop.z);
		solid(s, beam(post, hook, 0.05, 0.05), wood, 0.3);
		chain(s, new Vector3(hook.x, hook.y - 0.03, hook.z), lampY);
		lantern(s, new Vector3(hook.x, lampY, hook.z), stop.safeZone.radius, LANTERN_COLOURS[2], 0.71);
		const next = nextOf(stop);
		if (next) {
			const heading = routeHeading([stop.x, stop.z], next.interact.point);
			const finial = new Vector3(stop.x, ground + 1.96, stop.z);
			solid(
				s,
				beam(finial, new Vector3(finial.x, finial.y + 0.42, finial.z), 0.07, 0.07),
				wood,
				0.4
			);
			fingerpost(s, new Vector3(finial.x, finial.y + 0.3, finial.z), heading, 0.55);
		}
	}

	/** Bridge: single, slightly uneven planks with gaps on two stringers, posts and two rails. */
	function bridge() {
		const s = site('bridge');
		const [ax, az] = BRIDGE.a;
		const [bxx, bzz] = BRIDGE.b;
		const len = Math.hypot(bxx - ax, bzz - az);
		const ux = (bxx - ax) / len;
		const uz = (bzz - az) / len;
		const ya = bridgeEndY(0);
		const yb = bridgeEndY(1);
		const point = (t: number, across: number, lift = 0) =>
			new Vector3(
				ax + ux * len * t - uz * across,
				ya + (yb - ya) * t + BRIDGE.rise * Math.sin(Math.PI * t) + lift,
				az + uz * len * t + ux * across
			);
		const half = BRIDGE.width / 2;
		const planks = 15;
		for (let i = 0; i < planks; i++) {
			const t = (i + 0.5) / planks + (hash2(i, 2) - 0.5) * 0.008;
			const skew = (hash2(i, 3) - 0.5) * 0.012;
			const l = half + 0.04 + (hash2(i, 5) - 0.5) * 0.12;
			const r = half + 0.04 + (hash2(i, 6) - 0.5) * 0.12;
			// Top ≈ heightAt on the deck.
			solid(
				s,
				beam(point(t - skew, -l, -0.035), point(t + skew, r, -0.035), (len / planks) * 0.82, 0.07),
				tone(plank, 0.8 + 0.35 * hash2(i, 4)),
				0.3
			);
		}
		const segs = 9;
		for (let i = 0; i < segs; i++) {
			const t0 = i / segs;
			const t1 = (i + 1) / segs;
			for (const side of [-1, 1]) {
				solid(
					s,
					beam(point(t0, side * 0.55, -0.15), point(t1, side * 0.55, -0.15), 0.1, 0.12),
					wood,
					0.3
				);
				const off = side * (half + 0.05);
				solid(s, beam(point(t0, off, 0.74), point(t1, off, 0.74), 0.07, 0.07), wood, 0.35);
				solid(
					s,
					beam(point(t0, off, 0.4), point(t1, off, 0.4), 0.045, 0.045),
					tone(wood, 0.9),
					0.3
				);
			}
		}
		for (let i = 0; i <= 4; i++) {
			const t = i / 4;
			for (const side of [-1, 1]) {
				const p = point(t, side * (half + 0.05), 0.8);
				const foot = new Vector3(p.x, Math.min(groundAt(p.x, p.z), p.y - 0.8) - 0.1, p.z);
				solid(s, beam(foot, p, 0.1, 0.1), wood, 0.3);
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

	/**
	 * A pillar of cut stone courses: each block a little off-size, off-centre and turned; some
	 * courses miss half a block; the top course is broken and tilted.
	 */
	function pillar(
		s: Site,
		place: ReturnType<typeof placer>,
		lx: number,
		height: number,
		width: number,
		seed: number
	) {
		const course = 0.34;
		const n = Math.max(2, Math.round(height / course));
		for (let k = 0; k < n; k++) {
			const h = hash2(seed, k);
			const y = k * course + course / 2 - 0.1;
			const top = k === n - 1;
			const w = width * (0.94 + 0.1 * h) * (top ? 0.8 : 1);
			const colour = tone(ruin, 0.82 + 0.3 * hash2(k, seed + 1));
			if (k > 0 && !top && h < 0.2) {
				// A missing half block: only one half of this course is left.
				const sx = h < 0.1 ? -1 : 1;
				solid(
					s,
					place(
						block(w * 0.5, course * 0.92, w, (h - 0.1) * 0.6),
						new Vector3(lx + sx * w * 0.25, y, 0)
					),
					colour,
					0.75
				);
				continue;
			}
			const roll = top ? (h - 0.5) * 0.4 : 0;
			const off = (hash2(k + 3, seed) - 0.5) * 0.06;
			solid(
				s,
				place(
					block(w, course * (top ? 0.75 : 0.93), w, (h - 0.5) * 0.16, roll),
					new Vector3(lx + off, y, off * 0.7)
				),
				colour,
				0.75
			);
		}
	}

	function arches() {
		ARCHES.forEach((a, i) => {
			const s = site(`arch-${i}`);
			const ground = groundAt(a.x, a.z);
			const place = placer(a.x, ground, a.z, a.angle);
			const half = a.span / 2;
			const tall = 2.7;
			const short = 1.5 + 0.4 * hash2(i, 1);
			pillar(s, place, -half, tall, 0.56, i * 7 + 1);
			pillar(s, place, half, short, 0.56, i * 7 + 4);
			// Voussoirs from the tall pillar's top, broken off a little past the crown; one is
			// missing, leaving a gap.
			const r = half;
			for (let k = 0; k < 5; k++) {
				if (k === 3) continue;
				const a0 = Math.PI - (k / 8) * Math.PI;
				const a1 = Math.PI - ((k + 1) / 8) * Math.PI;
				const p0 = new Vector3(Math.cos(a0) * r, tall - 0.1 + Math.sin(a0) * r * 0.75, 0);
				const p1 = new Vector3(Math.cos(a1) * r, tall - 0.1 + Math.sin(a1) * r * 0.75, 0);
				solid(s, place(beam(p0, p1, 0.42, 0.5)), tone(ruin, 0.85 + 0.25 * hash2(i, k)), 0.75);
			}
			// Fallen blocks at the short pillar's foot (one is the missing voussoir).
			for (let k = 0; k < 4; k++) {
				const b = block(0.42, 0.3, 0.5, hash2(k, i) * 3, (hash2(i, k + 9) - 0.5) * 0.5);
				solid(
					s,
					place(b, new Vector3(half + 0.5 + k * 0.3, 0.1, 0.4 - k * 0.42)),
					tone(ruin, 0.8),
					0.7
				);
			}
		});
	}

	/** Fallen columns: drums lying a little apart and askew, the capital beside them. */
	function columns() {
		COLUMNS.forEach((c, i) => {
			const s = site(`column-${i}`);
			const ground = groundAt(c.x, c.z);
			const place = placer(c.x, ground, c.z, c.angle);
			const drums = 3;
			const drum = c.length / drums - 0.05;
			for (let k = 0; k < drums; k++) {
				const shaft = new CylinderGeometry(0.27, 0.3, drum, 9);
				shaft.rotateZ(Math.PI / 2);
				shaft.rotateY((hash2(i, k) - 0.5) * 0.18);
				const lx = -c.length / 2 + drum / 2 + k * (drum + 0.05);
				const lz = (hash2(k, i + 2) - 0.5) * 0.12;
				solid(
					s,
					place(shaft, new Vector3(lx, 0.22 - k * 0.02, lz)),
					tone(ruin, 0.9 + 0.15 * hash2(k, i)),
					0.7
				);
			}
			solid(
				s,
				place(block(0.7, 0.5, 0.7, 0.3, 0.12), new Vector3(c.length / 2 + 0.45, 0.2, 0.1)),
				tone(ruin, 0.85),
				0.7
			);
		});
	}

	function waystones() {
		WAYSTONES.forEach((w) => {
			const s = site('waystones');
			const target = nextStopNear(w.x, w.z, legs);
			const toward = target ? routeHeading([w.x, w.z], target.interact.point) : 0;
			const ground = groundAt(w.x, w.z);
			const place = placer(w.x, ground, w.z, toward);
			const slab = new BoxGeometry(0.42, 1.15, 0.24);
			// Leans its top toward the way to the next stop.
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
		if (stop.kind === 'shelter') shelter(stop);
		else if (stop.id === 'about') signpost(stop);
		else if (stop.kind === 'sign') noticeBoard(stop);
	}
	VILLAGE.forEach(({ plot, stop }, i) => {
		const lamp = stop?.lantern
			? { ...stop.lantern, radius: stop.safeZone.radius, colour: LANTERN_COLOURS[(i + 1) % 4] }
			: null;
		house('village', plot.x, plot.z, plot.angle, i + 5, lamp);
	});
	bridge();
	steppingStones();
	arches();
	columns();
	waystones();
	return { sites: [...sites.values()], lanterns, windows, halos };
}
