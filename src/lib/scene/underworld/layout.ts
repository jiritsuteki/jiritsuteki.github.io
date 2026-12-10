/**
 * Hand-authored valley layout (Phase 2.5): every rock cluster, tree, hut and the water body is
 * placed here by art direction; modules add procedural detail (noise, variation) on top.
 * Plain data + pure maths, no three.js, so Phase 3 can import it next to `heightAt`/`walkable`.
 *
 * World: y up, the camera looks toward -z. Water surface at y = WATER_Y (0). Scale: a horse is
 * about 1.2 units tall, the water is shallow (≤ 0.32 deep, under a horse's knee).
 *
 * Composition seen from the landscape camera (eye ≈ (0, 9, 10.5), pitch 32°):
 *   bottom ~28 %   grass slope rising toward the camera (z ≈ 0 … 5)
 *   middle ~20 %   dark water clearing spreading between rocks (z ≈ -4 … 0)
 *   top ~50 %      rock wall + wide waterfall (lip at z ≈ -6.2), sky gap above the lip notch
 */

export const WATER_Y = 0;

/** Waterfall: lip centre x, lip height/z, where it meets the water, half width at the lip. */
export const FALL = {
	x: -0.7,
	lipY: 4.7,
	lipZ: -6.2,
	footZ: -4.0,
	halfWidth: 1.8
} as const;

/** Ellipse (centre, radii) used for the water body's smooth union. */
interface Lobe {
	x: number;
	z: number;
	rx: number;
	rz: number;
}

/**
 * Water body as a smooth union of lobes (then edge noise). The plunge lobe sits under the fall,
 * the arms reach between the rock clusters, the front lobe licks toward the grass.
 */
export const WATER_LOBES: readonly Lobe[] = [
	{ x: -0.6, z: -2.1, rx: 5.0, rz: 1.8 }, // main clearing
	{ x: -0.7, z: -3.6, rx: 2.8, rz: 1.0 }, // plunge under the fall
	{ x: -5.3, z: -1.3, rx: 2.3, rz: 1.1 }, // left arm, toward hut-a's rocks
	{ x: 3.7, z: -1.2, rx: 2.0, rz: 1.1 }, // right arm
	{ x: 1.3, z: -0.3, rx: 2.1, rz: 0.9 } // front lobe toward the grass
];

/** Plunge zone under the fall: foam and churn, not walkable. */
export const PLUNGE = { x: FALL.x, z: -3.75, rx: 2.0, rz: 0.75 } as const;

/** Wall foot (z) at x: the ground rises steeply behind this line. */
export function wallFootZ(x: number) {
	return -4.25 + 0.35 * Math.sin(x * 0.55 + 0.8) + 0.25 * Math.sin(x * 1.3);
}

/** Grass slope toward the camera: starts at z0, rises toward z1. */
export const GRASS = { z0: 0.1, z1: 6.5, halfWidth: 12 } as const;

/**
 * Rock kinds: 'boulder' rounded mass, 'slab' flatter angular block, 'ledge' the mossy band
 * crossing in front of part of the fall (flattened, moss on top, hanging plants).
 */
export type RockKind = 'boulder' | 'slab' | 'ledge';

export interface RockSpec {
	x: number;
	z: number;
	/** Half extents before noise (world units). */
	sx: number;
	sy: number;
	sz: number;
	/** Extra lift above the ground under it. */
	lift: number;
	yaw: number;
	kind: RockKind;
	/** Footprint radius for `walkable` (0 = above the walkable area, ignored). */
	r: number;
}

const rock = (
	x: number,
	z: number,
	sx: number,
	sy: number,
	sz: number,
	lift: number,
	yaw: number,
	kind: RockKind = 'boulder',
	r = Math.max(sx, sz) * 0.85
): RockSpec => ({ x, z, sx, sy, sz, lift, yaw, kind, r });

/**
 * Overlapping clusters, asymmetric on purpose: a heavy left wall with the hut niche and the
 * ledge, a lower stepped right wall with a saddle (sky gap), strays in the water and on the
 * grass edge.
 */
export const ROCKS: readonly RockSpec[] = [
	// Left wall: big round masses stepping up beside the fall, overlapping
	rock(-3.3, -5.6, 1.5, 2.4, 1.3, 1.2, 0.3),
	rock(-4.9, -6.2, 2.0, 3.0, 1.6, 1.6, 1.1),
	rock(-7.2, -5.6, 2.3, 3.2, 1.9, 1.0, 0.4),
	rock(-9.6, -4.6, 2.2, 3.6, 2.0, 0.6, 2.0),
	rock(-5.9, -8.4, 2.6, 3.6, 2.0, 3.6, 0.8),
	rock(-2.9, -7.6, 1.5, 2.8, 1.3, 3.2, 1.6),
	rock(-8.8, -8.2, 2.8, 3.8, 2.2, 3.2, 2.6),
	// Hut-a niche: two rocks hugging the hut from the sides and front
	rock(-5.6, -3.6, 0.9, 0.8, 0.8, 0.0, 0.6, 'boulder', 0.8),
	rock(-2.35, -4.35, 0.8, 1.0, 0.7, 0.0, 1.9, 'boulder', 0.7),
	// The mossy ledge crossing in front of the fall's left half (above the water)
	rock(-4.6, -4.75, 1.9, 0.8, 0.5, 2.5, 0.05, 'ledge', 0),
	rock(-2.3, -4.6, 1.7, 0.75, 0.48, 2.2, -0.08, 'ledge', 0),
	rock(-0.9, -4.5, 0.9, 0.6, 0.42, 2.1, 0.2, 'ledge', 0),
	// Right wall: lower and stepped, a saddle at x ≈ 3 lets the sky through above
	rock(1.6, -5.5, 1.3, 2.2, 1.2, 1.0, -0.4),
	rock(3.2, -6.4, 1.6, 2.0, 1.4, 1.8, 0.9, 'slab'),
	rock(5.1, -5.0, 2.0, 2.6, 1.7, 0.6, 2.4),
	rock(7.4, -5.8, 2.4, 3.4, 2.0, 1.4, 1.6),
	rock(9.8, -4.2, 2.2, 3.0, 1.9, 0.5, 0.7),
	rock(5.8, -8.2, 2.6, 3.2, 2.0, 3.6, 0.2),
	rock(8.9, -8.6, 2.8, 3.8, 2.2, 3.8, 1.2),
	rock(1.9, -8.0, 1.6, 2.6, 1.4, 3.6, 2.2, 'slab'),
	// Hut-b rocks on the right slope
	rock(6.2, -2.5, 1.0, 0.9, 0.9, 0.0, 0.4, 'boulder', 0.9),
	rock(3.75, -4.0, 0.8, 0.7, 0.7, 0.0, 1.3, 'boulder', 0.7),
	// Strays: stepping stones in the water, boulders on the shore and the grass edge
	rock(-2.8, -2.6, 0.45, 0.3, 0.4, 0.0, 0.5, 'boulder', 0.42),
	rock(1.9, -2.9, 0.55, 0.36, 0.45, 0.0, 1.7, 'boulder', 0.5),
	rock(-7.4, -0.4, 0.9, 0.7, 0.8, 0.0, 0.2, 'boulder', 0.85),
	rock(6.3, 0.2, 0.8, 0.55, 0.7, 0.0, 2.1, 'slab', 0.75),
	rock(-4.1, 1.6, 0.5, 0.35, 0.45, 0.0, 1.0, 'boulder', 0.45)
];

export interface TreeSpec {
	x: number;
	z: number;
	/** Total height and widest radius (tall, thin cypress/pine silhouettes). */
	height: number;
	radius: number;
	/** Low-poly variant index (0..2) and lean (radians, toward ±x). */
	variant: number;
	lean: number;
}

/** Tall thin dark silhouettes at the frame edges; two in the foreground cut the frame. */
export const TREES: readonly TreeSpec[] = [
	{ x: -8.1, z: -2.0, height: 7.5, radius: 0.55, variant: 0, lean: 0.03 },
	{ x: -9.3, z: 0.5, height: 9.0, radius: 0.6, variant: 1, lean: -0.02 },
	{ x: -8.2, z: -6.8, height: 6.5, radius: 0.5, variant: 2, lean: 0.04 },
	{ x: 8.3, z: -2.4, height: 7.0, radius: 0.5, variant: 1, lean: -0.03 },
	{ x: 9.2, z: 0.2, height: 8.5, radius: 0.6, variant: 0, lean: 0.02 },
	{ x: 11.6, z: -5.6, height: 7.8, radius: 0.55, variant: 2, lean: -0.02 },
	// Foreground pair, cutting the left and right frame edges
	{ x: -5.1, z: 4.6, height: 9.5, radius: 0.38, variant: 2, lean: 0.04 },
	{ x: 5.8, z: 5.0, height: 10.5, radius: 0.4, variant: 0, lean: -0.05 }
];

export interface HutSpec {
	id: 'hut-a' | 'hut-b';
	x: number;
	z: number;
	/** Facing angle around y (front = local +z). */
	angle: number;
	/** Lantern on a post (or hung from the eave) beside the hut. */
	lantern: { x: number; z: number; height: number };
}

/** Half hidden in rock niches: hut-a beside the fall under the ledge, hut-b on the right slope. */
export const HUTS: readonly HutSpec[] = [
	{ id: 'hut-a', x: -3.9, z: -4.1, angle: 0.3, lantern: { x: -3.0, z: -3.35, height: 1.05 } },
	{ id: 'hut-b', x: 4.9, z: -3.4, angle: -0.45, lantern: { x: 4.1, z: -2.45, height: 1.0 } }
];

/** Footprint radius of a hut for `walkable`. */
export const HUT_RADIUS = 1.3;
