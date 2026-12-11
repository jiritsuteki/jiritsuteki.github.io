import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';
import { displayColor } from '../color';
import { FALL, GRASS, PLUNGE, WATER_LOBES, WATER_Y, wallFootZ } from './layout';
import { surface } from './materials';
import type { NavGrid } from './nav-grid';
import {
	boundarySdf,
	BRIDGE,
	bridgeLocal,
	creekSdf,
	pathSdf,
	STONE_TOP,
	STONES
} from './world-map';

/**
 * Valley ground. `heightAt`, `walkable` and `waterSdf` are pure functions (plain maths, no
 * three.js) built from `layout.ts` (the heart) and `world-map.ts` (the wider valley), so the
 * horse controller samples the same ground the mesh is built from.
 *
 * Phase 3A: once the nav grid is baked (`setNavGrid`), `heightAt` and `walkable` read it
 * (bilinear, O(1)); before that they fall back to the analytic functions below. Signatures are
 * unchanged. On the bridge deck and the stepping stones `heightAt` returns their top surface.
 */

function hash2(x: number, z: number) {
	const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
	return s - Math.floor(s);
}

/** Smooth value noise in 0..1. */
export function vnoise(x: number, z: number) {
	const ix = Math.floor(x);
	const iz = Math.floor(z);
	let fx = x - ix;
	let fz = z - iz;
	fx = fx * fx * (3 - 2 * fx);
	fz = fz * fz * (3 - 2 * fz);
	const a = hash2(ix, iz);
	const b = hash2(ix + 1, iz);
	const c = hash2(ix, iz + 1);
	const d = hash2(ix + 1, iz + 1);
	return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/** Low-frequency fBm in about -0.5..0.5. */
export function fbm(x: number, z: number) {
	return (
		vnoise(x, z) * 0.55 +
		vnoise(x * 2.1 + 7.3, z * 2.1 - 3.1) * 0.3 +
		vnoise(x * 4.3, z * 4.3) * 0.15 -
		0.5
	);
}

export const smooth01 = (t: number) => {
	const x = Math.min(1, Math.max(0, t));
	return x * x * (3 - 2 * x);
};

/** Polynomial smooth minimum (k = blend radius). */
function smin(a: number, b: number, k: number) {
	const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (b - a)) / k));
	return b + (a - b) * h - k * h * (1 - h);
}

/** Approximate signed distance to an axis-aligned ellipse (negative inside). */
function ellipse(x: number, z: number, cx: number, cz: number, rx: number, rz: number) {
	return (Math.hypot((x - cx) / rx, (z - cz) / rz) - 1) * Math.min(rx, rz);
}

/**
 * Water body as a signed distance (world units): < 0 inside the water. Smooth union of the
 * pool lobes and the creek, with a little edge noise, so the shoreline wanders.
 */
export function waterSdf(x: number, z: number): number {
	let d = creekSdf(x, z);
	for (const l of WATER_LOBES) d = smin(d, ellipse(x, z, l.x, l.z, l.rx, l.rz), 0.9);
	return d + (vnoise(x * 0.8 + 11, z * 0.8 - 4) - 0.5) * 0.55;
}

/**
 * The heart's grass slope (Phase 2.5 profile up to z ≈ 6.5, unchanged so the landing frame stays
 * as it was), then a rounded crest at z ≈ 9 and a soft fall to the lowland past z ≈ 16.
 */
function hillProfile(z: number) {
	const g = Math.max(0, z - GRASS.z0);
	if (g <= 6.4) return 0.27 * g + 0.022 * g * g;
	if (g <= 8.9) return 2.63 + 0.55 * (g - 6.4) - 0.11 * (g - 6.4) ** 2;
	return 0.5 + 2.82 * Math.exp(-(((g - 8.9) / 4.5) ** 2));
}

/** Ground height from precomputed water / path distances (the bake calls this per sample). */
export function groundHeightFrom(x: number, z: number, w: number, path: number): number {
	// Bed: ≤ 0.32 below the surface (under a horse's knee), a low lip at the waterline.
	let h = WATER_Y - 0.32 * smooth01(-w / 0.9) + 0.07 * smooth01(w / 0.35);
	const inland = smooth01(w / 1.3);
	// Heart hill across the middle, the rolling lowland elsewhere.
	const across = 1 - smooth01((Math.abs(x - 0.5) - 7) / 7);
	const lowland = 0.45 + 0.5 * fbm(x * 0.06 + 11, z * 0.06 - 5);
	const hill = hillProfile(z);
	const land = z < GRASS.z0 ? lowland * (1 - across) : lowland + (hill - lowland) * across;
	// The heart's west side still climbs (forested), only beside the heart.
	const west = 0.09 * Math.max(0, -x - 7.5) ** 2 * (1 - smooth01((z - 6) / 10));
	const onPath = 1 - smooth01((path + 0.2) / 0.8);
	const relief = fbm(x * 0.22 + 3, z * 0.22) * (0.25 + 0.6 * smooth01(w / 3)) * (1 - 0.7 * onPath);
	// Outside the walkable outline the forest floor rises a little.
	const edge = 2.2 * smooth01((boundarySdf(x, z) + 0.5) / 9);
	h += inland * (land + west + relief + edge);
	// Back wall rising behind the foot line, capped in a notch where the fall's channel runs.
	const behind = Math.max(0, wallFootZ(x) - z);
	const wall = 2.5 * behind ** 1.15 + relief * 2 * smooth01(behind);
	const notch = Math.exp(-((x - FALL.x) ** 2) / (FALL.halfWidth * FALL.halfWidth * 1.4));
	const cap = FALL.lipY - 0.25;
	h += wall + (Math.min(wall, cap) - wall) * notch;
	return h;
}

/** Analytic ground height (no bridge / stones). */
export function groundHeight(x: number, z: number) {
	return groundHeightFrom(x, z, waterSdf(x, z), pathSdf(x, z));
}

/**
 * Walkable mask without the stamped obstacles (signed distance, < 0 walkable): inside the
 * valley outline (kept off the forest edge), in front of the rock wall, outside the plunge.
 */
export function walkableBase(x: number, z: number): number {
	let d = Math.max(boundarySdf(x, z) + 0.6, wallFootZ(x) + 0.3 - z);
	d = Math.max(d, -ellipse(x, z, PLUNGE.x, PLUNGE.z, PLUNGE.rx, PLUNGE.rz));
	return d;
}

let grid: NavGrid | null = null;

/** Installs (or clears) the baked grid that `heightAt` / `walkable` read from. */
export function setNavGrid(next: NavGrid | null) {
	grid = next;
}

/** Bilinear sample of one of the grid's fields. */
export function sampleField(g: NavGrid, field: Float32Array, x: number, z: number) {
	const fx = Math.min(g.cols - 1.001, Math.max(0, (x - g.x0) / g.step));
	const fz = Math.min(g.rows - 1.001, Math.max(0, (z - g.z0) / g.step));
	const i = Math.floor(fx);
	const j = Math.floor(fz);
	const tx = fx - i;
	const tz = fz - j;
	const k = j * g.cols + i;
	const a = field[k];
	const b = field[k + 1];
	const c = field[k + g.cols];
	const d = field[k + g.cols + 1];
	return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

/** Ground height (bed under the water), from the grid when baked. */
export function groundAt(x: number, z: number) {
	return grid ? sampleField(grid, grid.height, x, z) : groundHeight(x, z);
}

/** Top of the bridge deck or a stepping stone at (x, z), or -Infinity. */
export function deckAt(x: number, z: number) {
	const b = bridgeLocal(x, z);
	if (b.along >= 0 && b.along <= 1 && Math.abs(b.across) <= BRIDGE.width / 2) {
		const ya = bridgeEndY(0);
		const yb = bridgeEndY(1);
		return ya + (yb - ya) * b.along + BRIDGE.rise * Math.sin(Math.PI * b.along);
	}
	for (const s of STONES) if (Math.hypot(x - s.x, z - s.z) <= s.r) return STONE_TOP;
	return -Infinity;
}

const bridgeEnds: [number, number] = [NaN, NaN];
/** Deck height at the bridge's ends: the bank ground there (cached, analytic). */
export function bridgeEndY(end: 0 | 1) {
	if (Number.isNaN(bridgeEnds[end])) {
		const [x, z] = end === 0 ? BRIDGE.a : BRIDGE.b;
		bridgeEnds[end] = Math.max(groundHeight(x, z), WATER_Y + 0.1) + 0.08;
	}
	return bridgeEnds[end];
}

/** Height the horse stands on at (x, z): ground, or the bridge deck / stone tops over it. */
export function heightAt(x: number, z: number): number {
	return Math.max(groundAt(x, z), deckAt(x, z));
}

/**
 * Walkable mask as a signed distance (world units): < 0 walkable, > 0 blocked. Walkable = the
 * valley floor, the shallow pool and creek (wadeable everywhere), the bridge and the stones;
 * minus the plunge zone, rocks, trees, houses, signs and ruins (stamped into the grid).
 */
export function walkable(x: number, z: number): number {
	return grid ? sampleField(grid, grid.walk, x, z) : walkableBase(x, z);
}

/** Water distance from the grid when baked (cheap per-frame lookups for the horse). */
export function waterAt(x: number, z: number) {
	return grid ? sampleField(grid, grid.water, x, z) : waterSdf(x, z);
}

/**
 * Terrain tiles built from the baked grid (one geometry per tile so the main and the
 * reflection cameras can cull them): vertex colours and surface classes as in Phase 2.5 (dark
 * emerald ground, class plant; wet near-black stone at the waterline and slate on the steep wall,
 * class rock) plus trodden paths (grey dirt, class rock: sparse dim glyphs). Normals come from
 * the grid's central differences, so tile edges match without seams. Low tier uses every second
 * sample.
 */
export function createTerrainTiles(g: NavGrid, lowTier: boolean): BufferGeometry[] {
	const stride = lowTier ? 2 : 1;
	const cols = Math.floor((g.cols - 1) / stride) + 1;
	const rows = Math.floor((g.rows - 1) / stride) + 1;
	const tile = lowTier ? 36 : 56;
	// Bare ground (Phase 3B, darkened in the fix): blue-black night soil leaning toward the fog
	// (#0b1118) at about the grass roots' luma, so the grass's darkening rim melts into it; mossy
	// patches stay faint.
	const ground = displayColor('#060c0d');
	const moss = displayColor('#0a1712');
	const wet = displayColor('#05080c');
	const slate = displayColor('#1a2028');
	const dirt = displayColor('#3c3b33');
	const h = (i: number, j: number) =>
		g.height[Math.min(g.rows - 1, j) * g.cols + Math.min(g.cols - 1, i)];
	const tiles: BufferGeometry[] = [];
	for (let tj = 0; tj < rows - 1; tj += tile) {
		for (let ti = 0; ti < cols - 1; ti += tile) {
			const nx = Math.min(tile, cols - 1 - ti) + 1;
			const nz = Math.min(tile, rows - 1 - tj) + 1;
			const count = nx * nz;
			const position = new Float32Array(count * 3);
			const normal = new Float32Array(count * 3);
			const plant = new Float32Array(count);
			const rim = new Float32Array(count);
			const colours = new Float32Array(count * 3);
			for (let b = 0; b < nz; b++) {
				for (let a = 0; a < nx; a++) {
					const v = b * nx + a;
					const gi = (ti + a) * stride;
					const gj = (tj + b) * stride;
					const k = Math.min(g.rows - 1, gj) * g.cols + Math.min(g.cols - 1, gi);
					const x = g.x0 + gi * g.step;
					const z = g.z0 + gj * g.step;
					position.set([x, g.height[k], z], v * 3);
					const dx = (h(gi + 1, gj) - h(Math.max(0, gi - 1), gj)) / (2 * g.step);
					const dz = (h(gi, gj + 1) - h(gi, Math.max(0, gj - 1))) / (2 * g.step);
					const len = Math.hypot(dx, 1, dz);
					const ny = 1 / len;
					normal.set([-dx / len, ny, -dz / len], v * 3);
					const w = g.water[k];
					const p = g.path[k];
					const steep = smooth01((1 - ny - 0.22) * 4);
					const wetness = smooth01(1 - w / 0.7);
					const trodden = (1 - smooth01((p + 0.25) / 0.5)) * (1 - wetness);
					plant[v] = (1 - steep) * (1 - wetness) * (1 - trodden);
					rim[v] = 0.06 + 0.7 * steep + 0.4 * wetness + 0.25 * trodden;
					const c = ground
						.clone()
						.lerp(moss, smooth01(vnoise(x * 0.45, z * 0.45) * 1.6 - 0.4) * 0.6);
					c.lerp(slate, steep * (0.7 + 0.3 * vnoise(x * 1.3 + 5, z * 1.3)));
					c.lerp(dirt, trodden * (0.75 + 0.25 * vnoise(x * 2.1, z * 2.1)));
					c.lerp(wet, wetness * 0.9).toArray(colours, v * 3);
				}
			}
			const index = new Uint32Array((nx - 1) * (nz - 1) * 6);
			let n = 0;
			for (let b = 0; b < nz - 1; b++) {
				for (let a = 0; a < nx - 1; a++) {
					const i0 = b * nx + a;
					const i1 = i0 + nx;
					index.set([i0, i1, i0 + 1, i0 + 1, i1, i1 + 1], n);
					n += 6;
				}
			}
			const geometry = new BufferGeometry();
			geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
			geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
			geometry.setIndex(new Uint32BufferAttribute(index, 1));
			geometry.setAttribute('aColor', new Float32BufferAttribute(colours, 3));
			surface(geometry, (i) => [plant[i], rim[i]]);
			geometry.computeBoundingSphere();
			tiles.push(geometry);
		}
	}
	return tiles;
}
