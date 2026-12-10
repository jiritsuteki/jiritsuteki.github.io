/**
 * The explorable valley (Phase 3A): map outline, creek, paths, stops and props, all placed by
 * hand. Plain data + pure maths (no three.js), shared by the terrain, the baked nav grid, the
 * structures and the horse controller. `layout.ts` keeps the valley heart (waterfall, pool, rock
 * walls) where the landing shot looks; this file grows the world around it.
 *
 * World: y up; the fixed-yaw cameras look toward -z. The waterfall closes the north end; the
 * valley opens south and east of the heart (asymmetric on purpose). Scale: a horse is ~1.25
 * units tall; trotting (~2.9 u/s) from the pool to the far south end takes about half a minute.
 */

export type Point = readonly [x: number, z: number];

/** Smallest box that holds the whole terrain mesh (walkable area + forest band). */
export const WORLD = { x0: -34, x1: 50, z0: -24, z1: 92 } as const;

/**
 * Walkable outline (closed polygon).
 * North of the heart the rock wall (`wallFootZ`) is the real limit; this edge sits behind it.
 * Outside the outline the ground rises a little and a dense dark forest takes over.
 */
export const BOUNDARY: readonly Point[] = [
	[-9, -7],
	[12, -7],
	[16.5, -3],
	[24, 2],
	[30, 10],
	[34, 22],
	[36, 36],
	[33.5, 50],
	[34, 62],
	[28, 74],
	[16, 80],
	[4, 78],
	[-8, 72],
	[-16, 62],
	[-20, 48],
	[-19.5, 34],
	[-15.5, 22],
	[-11.5, 12],
	[-9.8, 4],
	[-9.2, -2]
];

/** Clamp box for the follow camera's target (inside the outline's extent). */
export const CAMERA_BOUNDS = { x0: -17, x1: 33, z0: -3, z1: 75 } as const;

/** Shallow creek leaving the pool's right arm: centre line and half width along it. */
export const CREEK: readonly Point[] = [
	[3.2, -1.3],
	[6.0, -0.9],
	[9.0, 0.6],
	[12.0, 3.6],
	[14.0, 8.0],
	[14.6, 13.5],
	[13.4, 19.5],
	[14.8, 25.5],
	[18.0, 31.0],
	[21.5, 36.0],
	[22.0, 42.0],
	[19.8, 48.0],
	[20.6, 54.0],
	[24.0, 59.5],
	[27.0, 64.0],
	[28.5, 70.0],
	[29.5, 82.0]
];
export const CREEK_HALF_WIDTH = { start: 1.15, end: 1.3, middle: 0.95 } as const;

/** Trodden paths (polylines): dirt colour, flattened relief, no grass. */
export const PATHS: readonly (readonly Point[])[] = [
	// A: pool shore → over the grass hill → the bridge → east meadow
	[
		[0.6, 0.9],
		[0.5, 6.0],
		[2.0, 12.0],
		[6.0, 17.5],
		[10.6, 21.6],
		[12.2, 22.9],
		[16.2, 22.0],
		[21.0, 23.5],
		[27.0, 27.0],
		[31.0, 33.0],
		[31.2, 42.0],
		[28.5, 50.0],
		[24.6, 54.2]
	],
	// B: About sign → west side → south → the stepping stones (joins A's loop)
	[
		[-0.6, 2.2],
		[-2.6, 3.6],
		[-6.5, 9.0],
		[-9.5, 17.0],
		[-11.0, 28.0],
		[-11.5, 40.0],
		[-7.5, 50.0],
		[0.0, 57.0],
		[8.0, 60.5],
		[15.5, 59.4],
		[19.6, 57.4]
	]
];
export const PATH_HALF_WIDTH = 0.75;

/** Wooden bridge over the creek on path A: end points (west, east), deck width, arch rise. */
export const BRIDGE = {
	a: [12.0, 23.05] as Point,
	b: [16.3, 22.0] as Point,
	width: 1.7,
	rise: 0.5
};

/** Stepping stones across the creek on path B (flat tops just above the water). */
export const STONES: readonly { x: number; z: number; r: number }[] = [
	[20.0, 57.15],
	[20.75, 56.7],
	[21.5, 56.2],
	[22.25, 55.75],
	[23.0, 55.3],
	[23.7, 54.85]
].map(([x, z], i) => ({ x: x + (i % 2 ? 0.08 : -0.06), z, r: 0.36 + (i % 3) * 0.03 }));
export const STONE_TOP = 0.09;

export type StopId = 'slat-graph' | 'about' | 'halkbank';

/**
 * Lit stops (Phase 3B/4 data only; no behaviour yet). The safe zone is centred on the lantern and
 * the lantern's light ring radius IS `safeZone.radius` (the shader's falloff reads it), so look
 * and logic share one source.
 * No labels or content live here: Phase 4 binds the ids to data.ts / experiences.ts.
 */
export interface StopSpec {
	id: StopId;
	kind: 'house' | 'sign';
	/** Structure position and facing (front = local +z rotated by `angle`). */
	x: number;
	z: number;
	angle: number;
	/** Door point for houses (where Phase 3B dismounts and walks in). */
	door?: Point;
	lantern: { x: number; z: number; height: number };
	safeZone: { center: Point; radius: number };
	target: 'demo' | 'panel:about' | 'panel:experience';
}

export const STOPS: readonly StopSpec[] = [
	{
		// The heart's right-slope house (was hut-b), veranda toward the water's right arm.
		id: 'slat-graph',
		kind: 'house',
		x: 4.9,
		z: -3.4,
		angle: -0.45,
		door: [3.95, -1.45],
		// On the veranda's front-left corner post; height above the veranda deck.
		lantern: { x: 3.25, z: -2.29, height: 0.95 },
		safeZone: { center: [3.25, -2.29], radius: 3.2 },
		target: 'demo'
	},
	{
		// Signpost where path B leaves the pool shore (warm light in the landing frame).
		id: 'about',
		kind: 'sign',
		x: -2.0,
		z: 2.75,
		angle: 0.35,
		lantern: { x: -1.59, z: 2.65, height: 1.42 },
		safeZone: { center: [-1.59, 2.65], radius: 2.4 },
		target: 'panel:about'
	},
	{
		// Notice board at the west end of the bridge.
		id: 'halkbank',
		kind: 'sign',
		x: 9.7,
		z: 23.5,
		angle: 1.05,
		lantern: { x: 10.4, z: 22.58, height: 1.45 },
		safeZone: { center: [10.4, 22.58], radius: 2.4 },
		target: 'panel:experience'
	}
];

/** Dark, closed houses (natural world structures; no label, no content, no light). */
export const DIM_HOUSES: readonly { id: string; x: number; z: number; angle: number }[] = [
	{ id: 'hut-a', x: -3.9, z: -4.1, angle: 0.3 },
	{ id: 'dim-south', x: -5.0, z: 55.0, angle: 3.0 }
];

/** Broken stone arches (two pillars, one with a partial arch) across or beside paths. */
export const ARCHES: readonly { x: number; z: number; angle: number; span: number }[] = [
	{ x: -10.6, z: 33.0, angle: 0.08, span: 2.6 },
	{ x: 24.8, z: 25.4, angle: 1.04, span: 2.4 },
	{ x: 4.2, z: 58.9, angle: 1.16, span: 2.6 }
];

/** Fallen columns lying beside the paths. */
export const COLUMNS: readonly { x: number; z: number; angle: number; length: number }[] = [
	{ x: -13.6, z: 44.0, angle: 0.4, length: 2.6 },
	{ x: 28.4, z: 40.0, angle: 1.2, length: 2.2 },
	{ x: 8.6, z: 15.6, angle: -0.7, length: 2.0 }
];

/**
 * Waystones at path forks. Each leans its faint top glyph toward the nearest lit stop (the
 * `toward` id), so the decoration quietly points the way. No writing on them.
 */
export const WAYSTONES: readonly { x: number; z: number; toward: StopId }[] = [
	{ x: 3.0, z: 11.2, toward: 'halkbank' },
	{ x: -8.8, z: 23.4, toward: 'about' },
	{ x: 25.6, z: 55.6, toward: 'halkbank' },
	{ x: 31.2, z: 29.6, toward: 'halkbank' }
];

/** Small tree groves inside the walkable area (obstacles; placed off paths and water). */
export const GROVES: readonly { x: number; z: number; r: number; count: number }[] = [
	{ x: 21.5, z: 11.0, r: 3.4, count: 7 },
	{ x: -3.5, z: 36.5, r: 4.0, count: 9 },
	{ x: 9.0, z: 44.0, r: 3.0, count: 6 },
	{ x: 27.5, z: 16.0, r: 2.4, count: 4 },
	{ x: 12.5, z: 70.0, r: 3.0, count: 5 }
];

// ---------------------------------------------------------------------------------------------
// Pure geometry helpers

/** Distance from (x, z) to segment a→b and the parameter of the closest point. */
export function segment(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
	const dx = bx - ax;
	const dz = bz - az;
	const len2 = dx * dx + dz * dz;
	const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
	return { d: Math.hypot(x - ax - dx * t, z - az - dz * t), t };
}

/** Distance to a polyline and the arc parameter (0..1 along its length) of the closest point. */
export function polyline(points: readonly Point[], x: number, z: number) {
	let best = Infinity;
	let along = 0;
	let walked = 0;
	let total = 0;
	for (let i = 1; i < points.length; i++) {
		const [ax, az] = points[i - 1];
		const [bx, bz] = points[i];
		const len = Math.hypot(bx - ax, bz - az);
		const s = segment(x, z, ax, az, bx, bz);
		if (s.d < best) {
			best = s.d;
			along = walked + s.t * len;
		}
		walked += len;
		total = walked;
	}
	return { d: best, s: total > 0 ? along / total : 0 };
}

/** Signed distance to the walkable outline: < 0 inside. */
export function boundarySdf(x: number, z: number) {
	let d = Infinity;
	let inside = false;
	const n = BOUNDARY.length;
	for (let i = 0, j = n - 1; i < n; j = i++) {
		const [ax, az] = BOUNDARY[j];
		const [bx, bz] = BOUNDARY[i];
		d = Math.min(d, segment(x, z, ax, az, bx, bz).d);
		if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
	}
	return inside ? -d : d;
}

/** Distance from the creek's banks: < 0 inside the creek (no edge noise; terrain adds it). */
export function creekSdf(x: number, z: number) {
	const { d, s } = polyline(CREEK, x, z);
	const w = CREEK_HALF_WIDTH;
	const half =
		s < 0.5
			? w.start + (w.middle - w.start) * (s / 0.5)
			: w.middle + (w.end - w.middle) * ((s - 0.5) / 0.5);
	return d - half;
}

/** Distance to the nearest path centre line minus its half width (< 0 on a path). */
export function pathSdf(x: number, z: number) {
	let d = Infinity;
	for (const path of PATHS) d = Math.min(d, polyline(path, x, z).d);
	return d - PATH_HALF_WIDTH;
}

/** Bridge frame: axis unit vector, length, and the local (along 0..1, across) of a point. */
export function bridgeLocal(x: number, z: number) {
	const [ax, az] = BRIDGE.a;
	const [bx, bz] = BRIDGE.b;
	const len = Math.hypot(bx - ax, bz - az);
	const ux = (bx - ax) / len;
	const uz = (bz - az) / len;
	const along = ((x - ax) * ux + (z - az) * uz) / len;
	const across = -(x - ax) * uz + (z - az) * ux;
	return { along, across, len, ux, uz };
}

/** Deterministic hash in 0..1 for procedural placement. */
export function hash2(a: number, b: number) {
	const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
	return s - Math.floor(s);
}

/** Local → world offset for a structure rotated by `angle` about y (three's rotation.y). */
export function rotate(lx: number, lz: number, angle: number): [number, number] {
	const c = Math.cos(angle);
	const s = Math.sin(angle);
	return [lx * c + lz * s, -lx * s + lz * c];
}
