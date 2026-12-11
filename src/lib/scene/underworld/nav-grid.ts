import { HUT_RADIUS, ROCKS, TREES } from './layout';
import { groundHeightFrom, heightAt, walkable, walkableBase, waterSdf } from './terrain';
import { groveTrees } from './forest';
import { STOPS, VILLAGE } from './village';
import {
	ARCHES,
	BRIDGE,
	bridgeLocal,
	COLUMNS,
	GATE,
	pathSdf,
	rotate,
	SOFT_BLOCKS,
	WAYSTONES,
	WORLD
} from './world-map';

/**
 * Baked ground data for the whole map (Phase 3A): one regular grid (0.35 units) holding the
 * ground height, the water and path distances and the walkable signed distance with every
 * obstacle stamped in. `heightAt` / `walkable` read it bilinearly (O(1) per query, no SDF loop
 * over dozens of colliders per frame), the terrain tiles and the grass masks are built from it.
 * The bake runs in short slices during the idle preload, yielding to the browser in between.
 */

export interface NavGrid {
	x0: number;
	z0: number;
	step: number;
	cols: number;
	rows: number;
	height: Float32Array;
	water: Float32Array;
	path: Float32Array;
	/** Signed walkable distance (< 0 walkable), clamped to ±CLAMP. */
	walk: Float32Array;
	/** 1 where an obstacle footprint (rock, trunk, house, ruin) covers the sample. */
	blocked: Uint8Array;
}

const STEP = 0.35;
/** Walk distances are clamped to this; obstacle stamps reach this far around a footprint. */
const CLAMP = 1.5;
/** Time slice before yielding to the browser (ms). */
const SLICE = 9;

export type Obstacle =
	| { kind: 'circle'; x: number; z: number; r: number }
	| { kind: 'box'; x: number; z: number; hx: number; hz: number; angle: number };

/** Everything the horse cannot walk through, as circles and oriented boxes. */
export function obstacles(): Obstacle[] {
	const list: Obstacle[] = [];
	const circle = (x: number, z: number, r: number) => list.push({ kind: 'circle', x, z, r });
	const box = (x: number, z: number, hx: number, hz: number, angle: number) =>
		list.push({ kind: 'box', x, z, hx, hz, angle });
	for (const r of ROCKS) if (r.r > 0) circle(r.x, r.z, r.r);
	for (const t of TREES) circle(t.x, t.z, t.radius * 0.6);
	// Village houses (lit or dim); the lit ones add their lantern post below.
	for (const { plot } of VILLAGE) circle(plot.x, plot.z, HUT_RADIUS);
	for (const stop of STOPS) {
		if (stop.kind === 'shelter') {
			circle(stop.x, stop.z, HUT_RADIUS);
			const [vx, vz] = rotate(0, 1.25, stop.angle);
			box(stop.x + vx, stop.z + vz, 1.1, 0.52, stop.angle);
			if (stop.lantern) circle(stop.lantern.x, stop.lantern.z, 0.2);
		} else if (stop.kind === 'house') {
			if (stop.lantern) circle(stop.lantern.x, stop.lantern.z, 0.2);
		} else if (stop.id === 'about') {
			circle(stop.x, stop.z, 0.3);
		} else if (stop.kind === 'sign') {
			box(stop.x, stop.z, 1.0, 0.22, stop.angle);
		}
	}
	// The Sealed Gate: pillars, mouth and the broken walls on both sides, one solid strip (the
	// mouth is not walkable; the controller's soft block stops the horse gently before it).
	box(GATE.x, GATE.z + 0.5, GATE.wall + 0.4, 0.9, 0);
	for (const a of ARCHES) {
		for (const side of [-1, 1]) {
			const [ox, oz] = rotate((side * a.span) / 2, 0, a.angle);
			circle(a.x + ox, a.z + oz, 0.36);
		}
	}
	for (const c of COLUMNS) box(c.x, c.z, c.length / 2, 0.3, c.angle);
	for (const w of WAYSTONES) circle(w.x, w.z, 0.35);
	for (const t of groveTrees()) circle(t.x, t.z, 0.34);
	// Bridge rails: the deck is reached from its ends only (no wading under it).
	const { len, ux, uz } = bridgeLocal(BRIDGE.b[0], BRIDGE.b[1]);
	const angle = Math.atan2(ux, uz) - Math.PI / 2;
	const mx = (BRIDGE.a[0] + BRIDGE.b[0]) / 2;
	const mz = (BRIDGE.a[1] + BRIDGE.b[1]) / 2;
	for (const side of [-1, 1]) {
		const off = side * (BRIDGE.width / 2 + 0.12);
		box(mx - uz * off, mz + ux * off, len / 2 + 0.3, 0.12, angle);
	}
	return list;
}

/** Positive inside the obstacle (penetration depth), negative outside. */
function inside(o: Obstacle, x: number, z: number) {
	if (o.kind === 'circle') return o.r - Math.hypot(x - o.x, z - o.z);
	const [lx, lz] = rotate(x - o.x, z - o.z, -o.angle);
	const qx = Math.abs(lx) - o.hx;
	const qz = Math.abs(lz) - o.hz;
	const outside = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
	return -outside;
}

function reach(o: Obstacle) {
	return (o.kind === 'circle' ? o.r : Math.hypot(o.hx, o.hz)) + CLAMP;
}

export async function bakeNavGrid(yieldToBrowser: () => Promise<void>): Promise<NavGrid> {
	const cols = Math.floor((WORLD.x1 - WORLD.x0) / STEP) + 1;
	const rows = Math.floor((WORLD.z1 - WORLD.z0) / STEP) + 1;
	const n = cols * rows;
	const grid: NavGrid = {
		x0: WORLD.x0,
		z0: WORLD.z0,
		step: STEP,
		cols,
		rows,
		height: new Float32Array(n),
		water: new Float32Array(n),
		path: new Float32Array(n),
		walk: new Float32Array(n),
		blocked: new Uint8Array(n)
	};
	let slice = performance.now();
	for (let j = 0; j < rows; j++) {
		const z = WORLD.z0 + j * STEP;
		for (let i = 0; i < cols; i++) {
			const x = WORLD.x0 + i * STEP;
			const k = j * cols + i;
			const w = waterSdf(x, z);
			const p = pathSdf(x, z);
			grid.water[k] = w;
			grid.path[k] = p;
			grid.height[k] = groundHeightFrom(x, z, w, p);
			grid.walk[k] = Math.min(CLAMP, Math.max(-CLAMP, walkableBase(x, z)));
		}
		if (performance.now() - slice > SLICE) {
			await yieldToBrowser();
			slice = performance.now();
		}
	}
	for (const o of obstacles()) {
		const r = reach(o);
		const i0 = Math.max(0, Math.floor((o.x - r - WORLD.x0) / STEP));
		const i1 = Math.min(cols - 1, Math.ceil((o.x + r - WORLD.x0) / STEP));
		const j0 = Math.max(0, Math.floor((o.z - r - WORLD.z0) / STEP));
		const j1 = Math.min(rows - 1, Math.ceil((o.z + r - WORLD.z0) / STEP));
		for (let j = j0; j <= j1; j++) {
			for (let i = i0; i <= i1; i++) {
				const k = j * cols + i;
				const d = inside(o, WORLD.x0 + i * STEP, WORLD.z0 + j * STEP);
				if (d > grid.walk[k]) grid.walk[k] = Math.min(CLAMP, d);
				if (d > -0.25) grid.blocked[k] = 1;
			}
		}
	}
	return grid;
}

/**
 * Ray against the ground (bridge and stones included): marches the ray in small steps through
 * `heightAt`, then bisects the crossing. Returns null when the ray leaves the map first.
 */
export function raycastGround(
	ox: number,
	oy: number,
	oz: number,
	dx: number,
	dy: number,
	dz: number,
	maxDistance = 140
) {
	const step = 0.35;
	let prev = 0;
	for (let t = step; t <= maxDistance; t += step) {
		const x = ox + dx * t;
		const z = oz + dz * t;
		if (x < WORLD.x0 || x > WORLD.x1 || z < WORLD.z0 || z > WORLD.z1) {
			if (dy >= 0) return null;
			prev = t;
			continue;
		}
		if (oy + dy * t <= heightAt(x, z)) {
			let lo = prev;
			let hi = t;
			for (let k = 0; k < 10; k++) {
				const mid = (lo + hi) / 2;
				const mx = ox + dx * mid;
				const mz = oz + dz * mid;
				if (oy + dy * mid <= heightAt(mx, mz)) hi = mid;
				else lo = mid;
			}
			return { x: ox + dx * hi, y: oy + dy * hi, z: oz + dz * hi };
		}
		prev = t;
	}
	return null;
}

/**
 * The walkable point nearest to (x, z) on the way from (fromX, fromZ): the target itself when
 * a body of `radius` fits there, else the first such point stepping back toward the start.
 */
export function nearestWalkable(
	x: number,
	z: number,
	fromX: number,
	fromZ: number,
	radius: number
): [number, number] | null {
	if (walkable(x, z) < -radius) return [x, z];
	const len = Math.hypot(fromX - x, fromZ - z);
	const steps = Math.ceil(len / 0.25);
	for (let s = 1; s <= steps; s++) {
		const t = s / steps;
		const px = x + (fromX - x) * t;
		const pz = z + (fromZ - z) * t;
		if (walkable(px, pz) < -radius) return [px, pz];
	}
	return null;
}

/**
 * Click targets near a soft block (the Sealed Gate) are pulled back to its stopping line, so a
 * tap past the gate sends the horse to stand in front of it.
 */
export function clampTarget(x: number, z: number): [number, number] {
	for (const b of SOFT_BLOCKS) {
		const dx = x - b.x;
		const dz = z - b.z;
		const along = dx * b.nx + dz * b.nz;
		if (along >= b.stop || Math.hypot(dx, dz) > b.radius * 2.5) continue;
		// Sideways offset (perpendicular to n), kept within the gate's reach.
		const side = Math.max(-1, Math.min(1, -dx * b.nz + dz * b.nx));
		const d = b.stop + 0.5;
		return [b.x + b.nx * d - b.nz * side, b.z + b.nz * d + b.nx * side];
	}
	return [x, z];
}
