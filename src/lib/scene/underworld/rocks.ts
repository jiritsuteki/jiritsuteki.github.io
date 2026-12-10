import {
	BufferGeometry,
	Color,
	Float32BufferAttribute,
	IcosahedronGeometry,
	Matrix4,
	Quaternion,
	Vector3
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { displayColor } from '../color';
import { paint, surface } from './materials';
import { FALL, ROCKS, type RockKind, type RockSpec } from './layout';
import { PALETTE } from './palette';
import { heightAt, smooth01, vnoise } from './terrain';

/**
 * Rock masses from `ROCKS`: big rounded overlapping boulders (smooth-normal, noise-displaced
 * icosahedra; the big ones get two satellite lumps so clusters read as piles), angular slabs
 * (planar cuts) and the mossy ledge crossing in front of the fall. Per vertex `aSurf`: moss on
 * the top faces is class plant, bare rock class ground/rock with full rim strength, so the
 * shared moon shading gives near-black faces with bright ice-blue ridges.
 *
 * `createLedgeStrands` builds the thin plant strands hanging from the ledge over the fall
 * (vegetation attributes, drawn with the trees' swaying material).
 */

const UP = new Vector3(0, 1, 0);

/** 3-D-ish value noise from two 2-D planes, about 0..1. */
const noise3 = (x: number, y: number, z: number) =>
	(vnoise(x + y * 0.7, z - y * 0.3) + vnoise(z * 1.1 - 3.7, y * 1.2 + x * 0.4)) * 0.5;

function hash(n: number) {
	const s = Math.sin(n * 91.345 + 17.13) * 43758.5453;
	return s - Math.floor(s);
}

/** Transform of a rock spec: seated on the lower (front) ground, lifted, yawed, scaled. */
function rockMatrix({ x, z, sx, sy, sz, lift, yaw }: RockSpec) {
	const ground = Math.min(heightAt(x, z), heightAt(x, z + sz * 0.9));
	return new Matrix4().compose(
		new Vector3(x, ground + sy * 0.2 + lift, z),
		new Quaternion().setFromAxisAngle(UP, yaw),
		new Vector3(sx, sy, sz)
	);
}

/** Unit-sphere shape in local space by kind (noise lumps, planar cuts, flattened base). */
function shape(v: Vector3, kind: RockKind, seed: number) {
	const n1 = noise3(v.x * 1.3 + seed, v.y * 1.3, v.z * 1.3 - seed);
	const n2 = noise3(v.x * 3.6 - seed, v.y * 3.6 + 2, v.z * 3.6);
	if (kind !== 'slab') {
		v.multiplyScalar(1 + 0.34 * (n1 - 0.5) + 0.1 * (n2 - 0.5));
	} else {
		v.multiplyScalar(1 + 0.16 * (n1 - 0.5) + 0.06 * (n2 - 0.5));
		// Planar cuts: angular faces with bevelled (smooth) edges.
		for (let c = 0; c < 4; c++) {
			const a = hash(seed * 3.1 + c) * Math.PI * 2;
			const e = (hash(seed * 7.7 + c) - 0.35) * 0.8;
			const nx = Math.cos(a) * Math.cos(e);
			const ny = Math.sin(e);
			const nz = Math.sin(a) * Math.cos(e);
			const over = v.x * nx + v.y * ny + v.z * nz - 0.72;
			if (over > 0) v.set(v.x - nx * over, v.y - ny * over, v.z - nz * over);
		}
		if (v.y > 0.5) v.y = 0.5 + (v.y - 0.5) * 0.22;
	}
	// Flatten the base so rocks sit in the ground.
	if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.3;
	return v;
}

function rockGeometry(spec: RockSpec, matrix: Matrix4, seed: number, lowTier: boolean) {
	const size = Math.max(spec.sx, spec.sy, spec.sz);
	// Build time matters (the valley is built during the idle preload, ahead of the dive).
	const detail = lowTier ? (size > 1.4 ? 4 : 2) : size > 1.4 ? 6 : size > 0.7 ? 4 : 3;
	const source = new IcosahedronGeometry(1, detail);
	source.deleteAttribute('normal');
	source.deleteAttribute('uv');
	const geometry = mergeVertices(source);
	source.dispose();
	const pos = geometry.attributes.position;
	const v = new Vector3();
	for (let i = 0; i < pos.count; i++) {
		shape(v.fromBufferAttribute(pos, i), spec.kind, seed);
		pos.setXYZ(i, v.x, v.y, v.z);
	}
	geometry.applyMatrix4(matrix);
	geometry.computeVertexNormals();
	return geometry;
}

const SLATE = [displayColor('#181d25'), displayColor('#222933'), displayColor('#2e3640')];
const WET = displayColor('#090c11');
const MOSS_DARK = displayColor(PALETTE.emeraldDark);
const MOSS_LIGHT = displayColor(PALETTE.emeraldLight);

/** A placed rock (or lump) before colouring, with its inverse transform for occlusion. */
interface Piece {
	geometry: BufferGeometry;
	kind: RockKind;
	seed: number;
	/** Heavy moss (the ledge, the top of the wall); other boulders get thin patches. */
	heavy: boolean;
	inverse: Matrix4;
}

/**
 * Colour + surface. Bare slate with low-frequency tone variation and occlusion (crevices where
 * lumps overlap, the foot where a rock meets the ground), wet and darker near the fall; moss in
 * broken dark-emerald patches, written as rock class (green-tinted glyph texture, as in the
 * reference's mossy band) with a softer rim.
 */
function colourRock(piece: Piece, others: Piece[]) {
	const { geometry, kind, seed, heavy } = piece;
	const pos = geometry.attributes.position;
	const normal = geometry.attributes.normal;
	const moss = new Float32Array(pos.count);
	const c = new Color();
	const p = new Vector3();
	const q = new Vector3();
	const own = geometry.boundingSphere!;
	const near = others.filter((o) => {
		const b = o.geometry.boundingSphere!;
		return o !== piece && b.center.distanceTo(own.center) < b.radius + own.radius;
	});
	paint(geometry, (i) => {
		p.fromBufferAttribute(pos, i);
		const { x, y, z } = p;
		const ny = normal.getY(i);
		const tone = noise3(x * 0.55 + seed, y * 0.55, z * 0.55);
		const fine = noise3(x * 4.1, y * 4.1 - seed, z * 4.1);
		const grain = noise3(x * 9.3 - seed, y * 9.3, z * 9.3 + 4);
		c.copy(SLATE[0]).lerp(SLATE[1], smooth01(tone * 1.8 - 0.3));
		c.lerp(SLATE[2], smooth01((fine - 0.55) * 4) * 0.6);
		c.multiplyScalar(0.7 + 0.45 * tone);
		// Occlusion: inside the reach of an overlapping lump, and near the ground.
		let occ = 0;
		for (const o of near) {
			const d = q.copy(p).applyMatrix4(o.inverse).length();
			occ += 1 - smooth01((d - 0.85) / 0.75);
		}
		const lift = y - heightAt(x, z);
		const ao = (1 - 0.65 * Math.min(1, occ)) * (0.6 + 0.4 * smooth01(lift / 0.9));
		// Wet: low on the rocks around the pool and on the faces turned toward the fall.
		const nearFall = Math.exp(-((x - FALL.x) ** 2) / 9);
		const towardFall = Math.max(0, -Math.sign(x - FALL.x) * normal.getX(i)) * nearFall;
		const wet = Math.min(1, smooth01((0.7 - y) / 0.6) * 0.8 + towardFall);
		c.lerp(WET, wet * 0.75);
		// Moss: up-facing, broken by high-frequency noise (no clean cap edge).
		const edge = heavy
			? kind === 'ledge'
				? 0.1
				: 0.3
			: (kind === 'slab' ? 0.8 : 0.72) + 0.2 * hash(seed);
		const m = smooth01((ny - edge + (tone - 0.5) * 0.8 + (grain - 0.5) * 1.1) / 0.25);
		moss[i] = m * (1 - wet * 0.8);
		if (moss[i] > 0.02) {
			const g = MOSS_DARK.clone().lerp(MOSS_LIGHT, smooth01(fine * 1.6 - 0.3) * 0.7);
			c.lerp(g.multiplyScalar(0.55), moss[i]);
		}
		return c.multiplyScalar(ao);
	});
	return surface(geometry, (i) => [0, 1 - 0.35 * moss[i]]);
}

function place(spec: RockSpec, matrix: Matrix4, seed: number, lowTier: boolean, heavy: boolean) {
	const geometry = rockGeometry(spec, matrix, seed, lowTier);
	geometry.computeBoundingSphere();
	return { geometry, kind: spec.kind, seed, heavy, inverse: matrix.clone().invert() };
}

export function createRockGeometries(lowTier: boolean): BufferGeometry[] {
	const pieces: Piece[] = [];
	ROCKS.forEach((spec, k) => {
		const seed = k * 7.13 + 1.7;
		const matrix = rockMatrix(spec);
		const heavy = spec.kind === 'ledge' || spec.lift >= 3;
		pieces.push(place(spec, matrix, seed, lowTier, heavy));
		if (spec.kind === 'ledge') {
			// Lumpy band: five lumps, the front ones low and proud (a thick front lip).
			for (let j = 0; j < 5; j++) {
				const s = 0.42 + 0.2 * hash(seed + j * 5);
				const front = j % 2 === 0;
				const local = new Matrix4().compose(
					new Vector3(
						(j - 2) * 0.42 + (hash(seed + j) - 0.5) * 0.2,
						front ? -0.2 + 0.15 * hash(seed - j) : 0.05 + 0.25 * hash(seed - j),
						front ? 0.45 : 0.05
					),
					new Quaternion().setFromAxisAngle(UP, hash(seed * 3 + j) * 3),
					new Vector3(s * 0.8, s * (front ? 1.3 : 1.6), s * 1.3)
				);
				const sub = { ...spec, sx: spec.sx * s, sy: spec.sy * s, sz: spec.sz * s };
				const m = matrix.clone().multiply(local);
				pieces.push(place(sub, m, seed + j * 17, lowTier, true));
			}
			return;
		}
		// Big boulders get two lower satellite lumps in front: piles instead of single blobs.
		if (spec.kind !== 'boulder' || spec.sx < 1.4) return;
		for (const side of [-1, 1]) {
			const s = 0.42 + 0.14 * hash(seed + side);
			const local = new Matrix4().compose(
				new Vector3(side * (0.55 + 0.2 * hash(seed * 2 + side)), -0.32, 0.5),
				new Quaternion().setFromAxisAngle(UP, hash(seed - side) * 3),
				new Vector3(s * 1.1, s, s)
			);
			const sub = { ...spec, sx: spec.sx * s, sy: spec.sy * s, sz: spec.sz * s };
			const m = matrix.clone().multiply(local);
			pieces.push(place(sub, m, seed + side * 13, lowTier, heavy));
		}
	});
	return pieces.map((piece) => colourRock(piece, pieces));
}

/**
 * Thin plant strands hanging from the front edge of every ledge rock, longest over the fall.
 * Vegetation attributes: position, normal, aColor, aSway (x: 0 at the root → 1 at the tip,
 * y: phase). Front-facing ribbons (toward +z).
 */
export function createLedgeStrands(lowTier: boolean) {
	const position: number[] = [];
	const normal: number[] = [];
	const colour: number[] = [];
	const sway: number[] = [];
	const segs = 4;
	const root = new Vector3();
	const dark = displayColor('#07140a');
	const tip = displayColor('#1d4424');
	ROCKS.forEach((spec, k) => {
		if (spec.kind !== 'ledge') return;
		const matrix = rockMatrix(spec);
		const count = Math.round(spec.sx * (lowTier ? 7 : 12));
		for (let s = 0; s < count; s++) {
			const seed = k * 31 + s;
			const u = (s + hash(seed) * 0.8) / count;
			root.set(u * 1.7 - 0.85, -0.12 - 0.12 * hash(seed + 1), 0.78).applyMatrix4(matrix);
			const overFall = Math.exp(-((root.x - FALL.x - 0.2) ** 2) / 2.2);
			const length = (0.35 + 0.95 * hash(seed + 2) ** 1.5) * (0.7 + 1.4 * overFall);
			const width = 0.028 + 0.03 * hash(seed + 3);
			const curl = (hash(seed + 4) - 0.5) * 0.25;
			const phase = hash(seed + 5) * 6.28;
			for (let j = 0; j < segs; j++) {
				const ring = (t: number) => {
					const w = width * (1 - t * 0.7);
					const x = root.x + curl * t * t;
					const y = root.y - length * t;
					const z = root.z + 0.06 * t;
					return { l: [x - w, y, z], r: [x + w, y, z], t };
				};
				const a = ring(j / segs);
				const b = ring((j + 1) / segs);
				// Counter-clockwise seen from +z.
				for (const p of [a.l, b.r, a.r, a.l, b.l, b.r]) position.push(...p);
				for (const q of [a, b, a, a, b, b]) {
					normal.push(0, 0.25, 0.97);
					dark
						.clone()
						.lerp(tip, q.t * 0.9)
						.toArray(colour, colour.length);
					sway.push(q.t, phase);
				}
			}
		}
	});
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
	geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
	geometry.setAttribute('aColor', new Float32BufferAttribute(colour, 3));
	geometry.setAttribute('aSway', new Float32BufferAttribute(sway, 2));
	return geometry;
}
