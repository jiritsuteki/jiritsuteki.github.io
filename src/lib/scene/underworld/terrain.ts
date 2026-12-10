import { PlaneGeometry } from 'three';
import { displayColor } from '../color';
import {
	FALL,
	GRASS,
	HUT_RADIUS,
	HUTS,
	PLUNGE,
	ROCKS,
	TREES,
	WATER_LOBES,
	WATER_Y,
	wallFootZ
} from './layout';
import { paint, surface } from './materials';

/**
 * Valley ground. `heightAt`, `walkable` and `waterSdf` are pure functions (plain maths, no
 * three.js) built from `layout.ts`, so Phase 3's horse controller samples the same ground the
 * mesh is built from. World units: y up, the camera looks toward -z.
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
 * layout lobes with a little edge noise, so the shoreline wanders between the rocks.
 */
export function waterSdf(x: number, z: number): number {
	let d = Infinity;
	for (const l of WATER_LOBES) {
		const e = ellipse(x, z, l.x, l.z, l.rx, l.rz);
		d = d === Infinity ? e : smin(d, e, 0.9);
	}
	return d + (vnoise(x * 0.8 + 11, z * 0.8 - 4) - 0.5) * 0.55;
}

/** Ground height at (x, z). Under the water this is the (shallow) bed. */
export function heightAt(x: number, z: number): number {
	const w = waterSdf(x, z);
	// Bed: ≤ 0.32 below the surface (under a horse's knee), a low lip at the waterline.
	let h = WATER_Y - 0.32 * smooth01(-w / 0.9) + 0.07 * smooth01(w / 0.35);
	// Inland: grass slope rising toward the camera, side slopes, relief growing away from water.
	const inland = smooth01(w / 1.3);
	const gz = Math.max(0, z - GRASS.z0);
	const slope = 0.27 * gz + 0.022 * gz * gz;
	const sides = 0.09 * Math.max(0, Math.abs(x) - 7.5) ** 2;
	const relief = fbm(x * 0.22 + 3, z * 0.22) * (0.25 + 0.6 * smooth01(w / 3));
	h += inland * (slope + sides + relief);
	// Back wall rising behind the foot line, capped in a notch where the fall's channel runs.
	const behind = Math.max(0, wallFootZ(x) - z);
	const wall = 2.5 * behind ** 1.15 + relief * 2 * smooth01(behind);
	const notch = Math.exp(-((x - FALL.x) ** 2) / (FALL.halfWidth * FALL.halfWidth * 1.4));
	const cap = FALL.lipY - 0.25;
	h += wall + (Math.min(wall, cap) - wall) * notch;
	return h;
}

/**
 * Walkable mask as a signed distance (world units): < 0 walkable, > 0 blocked.
 * Walkable = the shallow water clearing, its shore and the lower grass slope; minus the plunge
 * zone under the fall, rocks, tree trunks and huts.
 */
export function walkable(x: number, z: number): number {
	let d = Math.max(Math.abs(x) - 7.8, z - 3.8, wallFootZ(x) + 0.3 - z);
	d = Math.max(d, -ellipse(x, z, PLUNGE.x, PLUNGE.z, PLUNGE.rx, PLUNGE.rz));
	for (const r of ROCKS) if (r.r > 0) d = Math.max(d, r.r - Math.hypot(x - r.x, z - r.z));
	for (const t of TREES) d = Math.max(d, t.radius * 0.6 - Math.hypot(x - t.x, z - t.z));
	for (const hut of HUTS) d = Math.max(d, HUT_RADIUS - Math.hypot(x - hut.x, z - hut.z));
	return d;
}

/**
 * Terrain mesh with vertex colours and surface classes: dark emerald ground (class plant),
 * wet near-black stone at the waterline and slate on the steep wall (class rock, with rims).
 * The mesh runs from behind the wall (z -22) to past the portrait camera's lowest ray (z 18).
 */
export function createTerrainGeometry(lowTier: boolean) {
	const geometry = new PlaneGeometry(52, 40, lowTier ? 96 : 160, lowTier ? 120 : 200);
	geometry.rotateX(-Math.PI / 2);
	geometry.translate(0, 0, -2);
	const pos = geometry.attributes.position;
	for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
	geometry.computeVertexNormals();
	geometry.deleteAttribute('uv');
	const normal = geometry.attributes.normal;
	const ground = displayColor('#0a1a0f');
	const moss = displayColor('#163a1c');
	const wet = displayColor('#05080c');
	const slate = displayColor('#1a2028');
	const plant = new Float32Array(pos.count);
	const rim = new Float32Array(pos.count);
	paint(geometry, (i) => {
		const x = pos.getX(i);
		const z = pos.getZ(i);
		const steep = smooth01((1 - normal.getY(i) - 0.22) * 4);
		const wetness = smooth01(1 - waterSdf(x, z) / 0.7);
		plant[i] = (1 - steep) * (1 - wetness);
		rim[i] = 0.06 + 0.7 * steep + 0.4 * wetness;
		const c = ground.clone().lerp(moss, smooth01(vnoise(x * 0.45, z * 0.45) * 1.6 - 0.4) * 0.8);
		c.lerp(slate, steep * (0.7 + 0.3 * vnoise(x * 1.3 + 5, z * 1.3)));
		return c.lerp(wet, wetness * 0.9);
	});
	return surface(geometry, (i) => [plant[i], rim[i]]);
}
