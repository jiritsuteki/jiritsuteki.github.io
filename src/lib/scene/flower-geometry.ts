import {
	BufferGeometry,
	Float32BufferAttribute,
	InstancedBufferAttribute,
	Matrix4,
	Vector3,
	Quaternion
} from 'three';

/**
 * The flower field is fully procedural: one camera-facing quad per instance, its five-petal
 * silhouette is computed in the fragment shader (flower-shaders.ts). No texture or model files.
 */

export interface FieldInstances {
	geometry: BufferGeometry;
	matrices: Matrix4[];
	count: number;
}

// 75% white, 25% pastel. Pastels only tint the petal tips in the shader.
const PASTELS: [number, number, number][] = [
	[0.8, 0.72, 0.98], // lilac
	[0.98, 0.74, 0.86], // pink
	[0.62, 0.92, 0.94] // cyan
];
const LEAF: [number, number, number] = [0.05, 0.14, 0.09];

/** Deterministic PRNG so every visit draws the same meadow. */
function mulberry32(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Gentle hill near the horizon so the skyline curves like the reference meadow. */
export function fieldHeight(x: number, z: number) {
	const far = Math.min(1, Math.max(0, (-z - 8) / 60));
	const hill = 7 * Math.exp(-(((x - 16) / 36) ** 2)) + 2.4 * Math.exp(-(((x + 38) / 22) ** 2));
	return hill * far * far;
}

export const FIELD = {
	cameraZ: 4,
	near: 3.1,
	far: -90
} as const;

/**
 * `spread` is the field's half-width growth per unit of distance; portrait screens use a narrow
 * field so the same instance budget fills what the camera actually sees.
 */
export function createFieldInstances(count: number, spread = 0.95, seed = 7): FieldInstances {
	const random = mulberry32(seed);
	const quad = new BufferGeometry();
	// Unit quad in -1..1; the vertex shader billboards and scales it.
	quad.setAttribute(
		'position',
		new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)
	);
	quad.setIndex([0, 1, 2, 0, 2, 3]);

	type Item = { x: number; y: number; z: number; s: number; kind: number; color: number[] };
	const items: Item[] = [];
	const halfWidth = (z: number) => 1.2 + (FIELD.cameraZ - z) * spread;
	const maxHalf = halfWidth(FIELD.far);
	let guard = 0;
	while (items.length < count && guard++ < count * 400) {
		const z = FIELD.near + (FIELD.far - FIELD.near) * random();
		const x = (random() * 2 - 1) * maxHalf;
		const distance = FIELD.cameraZ - z;
		// Area-uniform inside the view trapezoid, slightly denser close to the camera.
		if (Math.abs(x) > halfWidth(z)) continue;
		if (random() > Math.min(1, 3.2 / Math.pow(distance, 0.8))) continue;
		const leaf = random() < 0.07;
		let color: number[];
		if (leaf) color = [...LEAF];
		else if (random() < 0.75) {
			const w = 0.9 + random() * 0.1;
			color = [w, w, Math.min(1, w + 0.02)];
		} else color = [...PASTELS[Math.floor(random() * PASTELS.length)]];
		const s = (leaf ? 0.085 : 0.105) * (0.75 + random() * 0.6);
		items.push({ x, y: fieldHeight(x, z) + s * 0.4, z, s, kind: leaf ? 1 : 0, color });
	}
	// Far → near. The camera always looks down -z, so this order makes alpha blending correct
	// without per-frame sorting (wind and dive offsets are small relative to the spacing).
	items.sort((a, b) => a.z - b.z);

	const n = items.length;
	const colors = new Float32Array(n * 3);
	const phase = new Float32Array(n);
	const kind = new Float32Array(n);
	const spin = new Float32Array(n);
	const tilt = new Float32Array(n);
	const matrices: Matrix4[] = [];
	const position = new Vector3();
	const scale = new Vector3();
	const rotation = new Quaternion();
	items.forEach((item, i) => {
		colors.set(item.color, i * 3);
		phase[i] = random();
		kind[i] = item.kind;
		spin[i] = random() * Math.PI * 2;
		tilt[i] = item.kind ? 0.9 : 0.55 + random() * 0.45;
		position.set(item.x, item.y, item.z);
		scale.setScalar(item.s);
		matrices.push(new Matrix4().compose(position, rotation, scale));
	});
	quad.setAttribute('aColor', new InstancedBufferAttribute(colors, 3));
	quad.setAttribute('aPhase', new InstancedBufferAttribute(phase, 1));
	quad.setAttribute('aKind', new InstancedBufferAttribute(kind, 1));
	quad.setAttribute('aSpin', new InstancedBufferAttribute(spin, 1));
	quad.setAttribute('aTilt', new InstancedBufferAttribute(tilt, 1));
	return { geometry: quad, matrices, count: n };
}

/** Instance tiers: desktop, coarse/mobile, low power. */
export function flowerCount(): number {
	if (typeof window === 'undefined') return 1000;
	const nav = navigator as Navigator & { deviceMemory?: number };
	const lowPower =
		(nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency <= 2) ||
		(nav.deviceMemory !== undefined && nav.deviceMemory <= 2);
	if (lowPower) return 1000;
	const coarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;
	return coarse ? 2400 : 5600;
}
