import { PlaneGeometry } from 'three';
import { displayColor } from '../color';
import { paint } from './materials';

/**
 * Valley layout and terrain. `heightAt` and `walkable` are pure functions (plain maths, no
 * three.js) so Phase 3's horse controller can sample the same ground the mesh is built from.
 * World units: y up, the camera looks toward -z; the waterfall wall is at the back (-z).
 */

export const VALLEY = {
	/** Pool under the waterfall: centre, radius, water surface height. */
	pool: { x: 0, z: -5.7, r: 2.6, y: -0.42 },
	/** Open clearing in front of the pool (the walkable heart of the valley). */
	clearing: { x: 0, z: -1.0, rx: 6.2, rz: 2.8 },
	/** Waterfall: top lip and the point where it meets the pool. */
	fall: { x: 0, topZ: -13.4, footZ: -7.75, width: 2.3 },
	/** Wall foot: the ground rises steeply behind this z. */
	wallZ: -7.8,
	/** Grass band near the camera. */
	grass: { zMin: 1.4, zMax: 5.6, halfWidth: 13 },
	/** Huts (centre, facing angle around y) and their lanterns. */
	huts: [
		{ id: 'hut-a', x: -6.3, z: -1.9, angle: 0.6, lantern: { x: -4.9, z: -0.9 } },
		{ id: 'hut-b', x: 6.5, z: -0.6, angle: -0.65, lantern: { x: 5.15, z: 0.45 } }
	],
	/** Rock footprints (x, z, radius) matching rocks.ts: the masses framing the fall and strays. */
	rocks: [
		{ x: -2.4, z: -9.2, r: 1.3 },
		{ x: -3.8, z: -8.4, r: 1.9 },
		{ x: -5.5, z: -9, r: 2.2 },
		{ x: -6.6, z: -7.2, r: 1.2 },
		{ x: -7.4, z: -9.9, r: 2.4 },
		{ x: 2.5, z: -9.1, r: 1.3 },
		{ x: 4, z: -8.2, r: 1.9 },
		{ x: 5.7, z: -9.2, r: 2.2 },
		{ x: 6.9, z: -7, r: 1.1 },
		{ x: 7.6, z: -9.6, r: 2.3 },
		{ x: -9.8, z: 2.2, r: 0.9 },
		{ x: 10.5, z: -3.6, r: 1 },
		{ x: -2, z: -7.6, r: 0.6 },
		{ x: 2.2, z: -7.4, r: 0.5 }
	]
} as const;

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
function fbm(x: number, z: number) {
	return (
		vnoise(x, z) * 0.55 +
		vnoise(x * 2.1 + 7.3, z * 2.1 - 3.1) * 0.3 +
		vnoise(x * 4.3, z * 4.3) * 0.15 -
		0.5
	);
}

const smooth01 = (t: number) => {
	const x = Math.min(1, Math.max(0, t));
	return x * x * (3 - 2 * x);
};

/** Ground height at (x, z). */
export function heightAt(x: number, z: number): number {
	const { pool, clearing, wallZ } = VALLEY;
	const bowl = 0.01 * (x * x * 0.55 + (z - 1) * (z - 1) * 0.3);
	const sides = 0.05 * Math.max(0, Math.abs(x) - 5) ** 2;
	// Waterfall wall, notched by a gully where the fall runs.
	const behind = Math.max(0, wallZ - z);
	const gully = Math.exp(-(x * x) / 2.2);
	const wall = 1.9 * behind ** 1.15 * (1 - 0.3 * gully);
	const dp = Math.hypot(x - pool.x, z - pool.z);
	const basin = -1.05 * smooth01(1 - dp / (pool.r + 1.4));
	// The clearing and the pool are calmer; the fBm grows toward the slopes.
	const ex = (x - clearing.x) / clearing.rx;
	const ez = (z - clearing.z) / clearing.rz;
	const calm = Math.min(smooth01(Math.hypot(ex, ez) - 0.6), smooth01(dp / (pool.r + 1) - 0.3));
	const relief = fbm(x * 0.16 + 3, z * 0.16) * (0.35 + 1.1 * calm);
	return bowl + sides + wall + basin + relief;
}

/**
 * Walkable mask as a signed distance (world units): < 0 walkable, > 0 blocked.
 * Walkable = the clearing ∪ a ring around the pool rim; minus the pool interior, rocks and huts.
 */
export function walkable(x: number, z: number): number {
	const { pool, clearing, rocks, huts } = VALLEY;
	const ex = (x - clearing.x) / clearing.rx;
	const ez = (z - clearing.z) / clearing.rz;
	const clearingSdf = (Math.hypot(ex, ez) - 1) * Math.min(clearing.rx, clearing.rz);
	const dp = Math.hypot(x - pool.x, z - pool.z);
	const rim = Math.abs(dp - (pool.r + 0.6)) - 0.6;
	let d = Math.min(clearingSdf, rim);
	d = Math.max(d, pool.r + 0.05 - dp);
	for (const rock of rocks) d = Math.max(d, rock.r - Math.hypot(x - rock.x, z - rock.z));
	for (const hut of huts) d = Math.max(d, 1.3 - Math.hypot(x - hut.x, z - hut.z));
	return d;
}

/** Terrain mesh with vertex colours: grass, moss, wet stone, slate. */
export function createTerrainGeometry(lowTier: boolean) {
	const seg = lowTier ? 64 : 128;
	const geometry = new PlaneGeometry(60, 46, seg, seg);
	geometry.rotateX(-Math.PI / 2);
	geometry.translate(0, 0, -5);
	const pos = geometry.attributes.position;
	for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
	geometry.computeVertexNormals();
	const normal = geometry.attributes.normal;
	const grass = displayColor('#1b2e22');
	const moss = displayColor('#27392b');
	const wet = displayColor('#1e2630');
	const slate = displayColor('#2f343c');
	const { pool, fall } = VALLEY;
	return paint(geometry, (i) => {
		const x = pos.getX(i);
		const z = pos.getZ(i);
		const steep = 1 - normal.getY(i);
		const n = vnoise(x * 0.45, z * 0.45);
		const c = grass.clone().lerp(moss, n);
		// Steep ground turns to slate; near the water it is wet dark stone.
		c.lerp(slate, smooth01((steep - 0.18) * 3.5));
		const nearWater = Math.max(
			smooth01(1 - (Math.hypot(x - pool.x, z - pool.z) - pool.r) / 1.6),
			smooth01(1 - Math.abs(x - fall.x) / 2.6) * smooth01((fall.footZ + 0.5 - z) / 2)
		);
		return c.lerp(wet, nearWater * 0.85);
	});
}
