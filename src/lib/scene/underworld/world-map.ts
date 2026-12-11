/**
 * The explorable valley (Phase 3A): map outline, creek, paths, stops and props, all placed by
 * hand. Plain data + pure maths (no three.js), shared by the terrain, the baked nav grid, the
 * structures and the horse controller. `layout.ts` keeps the valley heart (waterfall, pool, rock
 * walls) where the landing shot looks; this file grows the world around it.
 *
 * World: y up; the fixed-yaw cameras look toward -z. The waterfall closes the north end; the
 * valley opens south and east of the heart (asymmetric on purpose). Scale: a horse is ~1.25
 * units tall; trotting (~2.9 u/s) from the pool to the far south end takes about half a minute.
 *
 * Phase 3B: discovery order shelter → About → Halkbank → village → Sealed Gate over the same
 * branching, looping paths (no corridor). The village is data driven (`VILLAGE_PLOTS` +
 * `village.ts`); this file stays free of three.js and of app imports.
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
	],
	// Village lanes off path A (east meadow), in front of each row of houses
	[
		[31.05, 37.3],
		[27.4, 37.5],
		[23.9, 38.2]
	],
	[
		[30.66, 43.6],
		[27.6, 43.7],
		[24.2, 44.5]
	],
	// Spur from path B (west of the stepping stones) down to the Sealed Gate
	[
		[13.5, 59.7],
		[14.6, 64.4],
		[15.0, 69.2],
		[14.0, 73.4],
		[13.4, 76.2]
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

/** Graph-only links that are not trodden paths (the stepping stones across the creek). */
export const CROSSINGS: readonly (readonly Point[])[] = [
	[
		[19.6, 57.4],
		[21.6, 56.1],
		[24.6, 54.2]
	]
];

/**
 * Stop ids: the fixed stops below plus the village houses, whose ids are the project ids from
 * `data.ts` (see `village.ts`), so the type is string based.
 */
export type StopId = string;
export type StopKind = 'shelter' | 'house' | 'sign' | 'gate';
export type StopTarget = 'demo' | 'panel:about' | 'panel:experience' | 'none';

/**
 * A stop (Phase 3B data; Phase 3C/4 add the behaviour). The safe zone is centred on the lantern
 * and the lantern's light ring radius IS `safeZone.radius` (the shader's falloff reads it), so
 * look and logic share one source. No labels or content live here: Phase 4 binds the ids.
 */
export interface StopSpec {
	id: StopId;
	kind: StopKind;
	/**
	 * Discovery order (0 = the waterfall shelter … 4 = the Sealed Gate). Not a forced route:
	 * signs, waystones and the guiding wisps point toward the next stop in this order.
	 * Village houses get 3 + i / 100.
	 */
	order: number;
	/** Structure position and facing (front = local +z rotated by `angle`). */
	x: number;
	z: number;
	angle: number;
	/** Door point for houses (where Phase 3C dismounts and walks in). */
	door?: Point;
	/** Lantern (world xz, height above the ground or deck); the gate has none. */
	lantern?: { x: number; z: number; height: number };
	safeZone: { center: Point; radius: number };
	/** Where the Phase 3C `[E]` prompt appears (point + reach). */
	interact: { point: Point; radius: number };
	target: StopTarget;
	/** Village houses: the project id in `data.ts`. */
	projectId?: string;
}

/** The Sealed Gate at the south boundary: centre of its mouth, facing north (front −z). */
export const GATE = { x: 13.4, z: 77.6, angle: Math.PI, opening: 1.5, wall: 5.4 } as const;

/**
 * Stops that do not depend on the project data. `village.ts` adds one stop per published
 * project house and exports the merged, ordered `STOPS`.
 */
export const FIXED_STOPS: readonly StopSpec[] = [
	{
		// The landing frame's lit building (the Phase 3A Slat Graph house), now a small shelter by
		// the waterfall: same place, same light. Not enterable yet; Phase 3C wakes up here.
		id: 'shelter',
		kind: 'shelter',
		order: 0,
		x: 4.9,
		z: -3.4,
		angle: -0.45,
		door: [3.95, -1.45],
		// On the porch's front-left post; height above the porch deck.
		lantern: { x: 3.25, z: -2.29, height: 0.95 },
		safeZone: { center: [3.25, -2.29], radius: 3.2 },
		interact: { point: [3.9, -1.2], radius: 1.4 },
		target: 'none'
	},
	{
		// Signpost where path B leaves the pool shore (warm light in the landing frame).
		id: 'about',
		kind: 'sign',
		order: 1,
		x: -2.0,
		z: 2.75,
		angle: 0.35,
		lantern: { x: -1.59, z: 2.65, height: 1.42 },
		safeZone: { center: [-1.59, 2.65], radius: 2.4 },
		interact: { point: [-1.6, 3.65], radius: 1.3 },
		target: 'panel:about'
	},
	{
		// Notice board at the west end of the bridge.
		id: 'halkbank',
		kind: 'sign',
		order: 2,
		x: 9.7,
		z: 23.5,
		angle: 1.05,
		lantern: { x: 10.4, z: 22.58, height: 1.45 },
		safeZone: { center: [10.4, 22.58], radius: 2.4 },
		interact: { point: [10.6, 24.0], radius: 1.3 },
		target: 'panel:experience'
	},
	{
		// The Sealed Gate: the end of the short spur down to the south boundary.
		id: 'sealed-gate',
		kind: 'gate',
		order: 4,
		x: GATE.x,
		z: GATE.z,
		angle: GATE.angle,
		safeZone: { center: [GATE.x, GATE.z - 1.6], radius: 1.6 },
		interact: { point: [GATE.x, GATE.z - 1.3], radius: 1.2 },
		target: 'none'
	}
];

/** Where the horse stands when the valley opens (the landing frame). */
export const HORSE_START = { x: 0.6, z: 1.6, heading: Math.PI } as const;

/**
 * Phase 3C wake-up point: in front of the waterfall shelter, inside its safe zone, facing the
 * horse, which waits at its start point a few steps away.
 */
export const SPAWN = {
	x: 3.85,
	z: -1.1,
	heading: -0.88,
	stop: 'shelter',
	horse: HORSE_START,
	safeZone: FIXED_STOPS[0].safeZone
} as const;

/**
 * Gentle impassable spots (generic; the gate is the first): inside `radius` the horse slows
 * while heading toward the centre and stands still `stop` units from it. (nx, nz) points from
 * the centre into the walkable side; click targets are clamped to `stop` along it.
 */
export interface SoftBlock {
	x: number;
	z: number;
	nx: number;
	nz: number;
	radius: number;
	stop: number;
}
export const SOFT_BLOCKS: readonly SoftBlock[] = [
	{ x: GATE.x, z: GATE.z, nx: 0, nz: -1, radius: 3.2, stop: 1.2 }
];

/**
 * Village plots in the east meadow after the bridge (between path A and the creek).
 * `village.ts` fills them with the projects of `data.ts` in order: a published project gets a
 * lit house, a coming-soon project or an empty plot a dim one. Door and lantern are local
 * offsets (front = local +z); the lantern ring radius is the house's safe zone. Out of plots:
 * add a row here (inside `VILLAGE_GROWTH`).
 */
export interface VillagePlot {
	id: string;
	x: number;
	z: number;
	angle: number;
	door: Point;
	lantern: { x: number; z: number; height: number };
	radius: number;
}
const plot = (id: string, x: number, z: number, angle: number): VillagePlot => ({
	id,
	x,
	z,
	angle,
	door: [-0.35, 1.5],
	lantern: { x: 0.98, z: 1.12, height: 1.5 },
	radius: 3.0
});
export const VILLAGE_PLOTS: readonly VillagePlot[] = [
	plot('plot-1', 28.3, 34.4, 0.1),
	plot('plot-2', 24.7, 35.0, -0.12),
	plot('plot-3', 28.4, 40.6, 0.16),
	plot('plot-4', 25.0, 41.4, -0.05)
];

/**
 * Where the village grows next, kept empty (no grove, ruin or column is placed here): new plots
 * go in this box, south of the second lane.
 */
export const VILLAGE_GROWTH = { x0: 22.6, x1: 27.6, z0: 45.8, z1: 51.5 } as const;

/** Broken stone arches (two pillars, one with a partial arch) across or beside paths. */
export const ARCHES: readonly { x: number; z: number; angle: number; span: number }[] = [
	{ x: -10.6, z: 33.0, angle: 0.08, span: 2.6 },
	{ x: 24.8, z: 25.4, angle: 1.04, span: 2.4 },
	{ x: 4.2, z: 58.9, angle: 1.16, span: 2.6 }
];

/** Fallen columns lying beside the paths. */
export const COLUMNS: readonly { x: number; z: number; angle: number; length: number }[] = [
	{ x: -13.6, z: 44.0, angle: 0.4, length: 2.6 },
	{ x: 20.4, z: 30.0, angle: 0.5, length: 2.2 },
	{ x: 8.6, z: 15.6, angle: -0.7, length: 2.0 }
];

/**
 * Waystones at path forks. Each leans its faint top glyph along the shortest path toward the
 * next stop in discovery order (`path-graph.ts`); no direction is written by hand.
 */
export const WAYSTONES: readonly { x: number; z: number }[] = [
	{ x: 3.0, z: 11.2 },
	{ x: -8.8, z: 23.4 },
	{ x: 25.6, z: 55.6 },
	{ x: 31.2, z: 29.6 },
	{ x: 32.5, z: 39.2 },
	{ x: 12.4, z: 61.7 }
];

/** Small tree groves inside the walkable area (obstacles; placed off paths and water). */
export const GROVES: readonly { x: number; z: number; r: number; count: number }[] = [
	{ x: 21.5, z: 11.0, r: 3.4, count: 7 },
	{ x: -3.5, z: 36.5, r: 4.0, count: 9 },
	{ x: 9.0, z: 44.0, r: 3.0, count: 6 },
	{ x: 27.5, z: 16.0, r: 2.4, count: 4 },
	{ x: 7.0, z: 68.5, r: 3.0, count: 5 }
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

/**
 * Signed distance to the nearest safe zone (< 0 inside one). Pure; pass `STOPS` from
 * `village.ts` for the full set (the village houses live there).
 */
export function safeZoneDistance(
	x: number,
	z: number,
	stops: readonly Pick<StopSpec, 'safeZone'>[] = FIXED_STOPS
) {
	let d = Infinity;
	for (const { safeZone } of stops) {
		const [cx, cz] = safeZone.center;
		d = Math.min(d, Math.hypot(x - cx, z - cz) - safeZone.radius);
	}
	return d;
}
