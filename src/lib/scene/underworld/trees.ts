import { BufferGeometry, Color, Float32BufferAttribute, Mesh } from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { displayColor } from '../color';
import { TREES, type TreeSpec } from './layout';
import { merge, REFLECT_LAYER, valleyMaterial, type ValleyUniforms } from './materials';
import { heightAt } from './terrain';

/**
 * Tall thin cypress/pine silhouettes from `TREES` (three procedural low-poly variants) plus
 * any extra vegetation ribbons (the ledge strands), merged into one draw. Near-black emerald
 * with a faint moon rim on the lit side, class plant. The tops sway in the vertex shader
 * (`uWind`, 0 under reduced motion → static).
 */

const VEGETATION_ATTRIBUTES = ['position', 'normal', 'aColor', 'aSway'];

export const TREE_FRAGMENT_BODY = /* glsl */ `
	vec3 n = normalize(vNormal);
	vec3 v = normalize(cameraPosition - vWorld);
	vec3 col = moonShade(vColor, n, v, 0.22) + lantern(vWorld, n) * (vColor * 1.6 + 0.015);
	CLASS_OUT(applyFog(col, vWorld, vDepth), ${CLASS.plant});
`;

const VERTEX = /* glsl */ `
attribute vec3 aColor;
attribute vec2 aSway;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	float w = aSway.x * aSway.x * uWind;
	float t = uTime;
	world.x += (sin(t * 0.8 + aSway.y) * 0.7 + sin(t * 1.9 + aSway.y * 1.7) * 0.3) * 0.14 * w;
	world.z += sin(t * 0.6 + aSway.y * 0.6) * 0.06 * w;
	vWorld = world.xyz;
	vNormal = normalize(mat3(modelMatrix) * normal);
	vColor = aColor;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
${TREE_FRAGMENT_BODY}
}
`;

function hash(n: number) {
	const s = Math.sin(n * 78.233 + 4.17) * 43758.5453;
	return s - Math.floor(s);
}

/** Ring profile (height fraction t, radius fraction) of each variant. */
function profile(variant: number, seed: number): [number, number][] {
	if (variant === 0) {
		// Cypress: a narrow spindle, widest low, lumpy, pointed top.
		const rings: [number, number][] = [
			[0, 0.12],
			[0.06, 0.1]
		];
		for (let i = 0; i <= 15; i++) {
			const t = 0.08 + (i / 16) * 0.9;
			const env = t < 0.3 ? 0.7 + t : 1 - ((t - 0.3) / 0.72) ** 1.4;
			rings.push([t, env * (0.85 + 0.3 * hash(seed + i))]);
		}
		rings.push([1, 0]);
		return rings;
	}
	// Pines: stacked drooping tiers on a thin trunk; variant 2 is sparser and more ragged.
	const tiers = variant === 1 ? 9 : 12;
	const rings: [number, number][] = [
		[0, 0.08],
		[0.12, 0.06]
	];
	for (let i = 0; i < tiers; i++) {
		const t0 = 0.12 + (i / tiers) * 0.84;
		const span = 0.84 / tiers;
		const width = (1 - i / tiers) ** 0.75 * (variant === 2 ? 0.6 + 0.6 * hash(seed + i) : 1);
		rings.push([t0 + span * 0.02, width]);
		rings.push([t0 + span * 0.98, width * 0.3]);
	}
	rings.push([1, 0]);
	return rings;
}

/**
 * One tree from a spec. `sides` overrides the ring resolution and `base` the root height (the
 * instanced forest builds unit trees at the origin with these).
 */
export function treeGeometry(
	spec: TreeSpec,
	seed: number,
	lowTier: boolean,
	sides = lowTier ? 6 : 9,
	base = heightAt(spec.x, spec.z) - 0.2
) {
	const rings = profile(spec.variant, seed);
	const dark = displayColor('#030805');
	const top = displayColor('#0b1d10');
	const position: number[] = [];
	const colour: number[] = [];
	const sway: number[] = [];
	const phase = hash(seed + 99) * 6.28;
	// Phase 3B: a slight bend in the trunk (grows with height, in radius units) and tiers that
	// drift sideways (smooth in height, so each tier keeps its shape but sits off-centre).
	const bendX = (hash(seed + 5) - 0.5) * 0.55;
	const bendZ = (hash(seed + 6) - 0.5) * 0.55;
	const drift = spec.variant === 0 ? 0.1 : 0.24;
	const point = (r: number, s: number) => {
		const [t, w] = rings[r];
		const k = s % sides;
		// Branch tips: alternate long/short spokes on the wide rings of a tier, and now and then a
		// longer bare one (a broken branch end).
		const wide = rings[r][1] > (rings[r + 1]?.[1] ?? 0);
		const broken = hash(seed + r * 31 + k * 7) > (spec.variant === 0 ? 0.95 : 0.9);
		const jag =
			spec.variant === 0
				? (0.85 + 0.3 * hash(seed + r * 13 + k)) * (broken ? 1.3 : 1)
				: wide
					? (k % 2 === 0 ? 1.2 : 0.65) * (0.8 + 0.4 * hash(seed + r * 13 + k)) * (broken ? 1.45 : 1)
					: 0.8 + 0.3 * hash(seed + r * 13 + k);
		const a = (k / sides) * Math.PI * 2 + r * 0.6 + seed;
		const radius = w * spec.radius * jag;
		const y = t * spec.height;
		const off = drift * w * spec.radius;
		const ox = Math.sin(t * 11 + seed) * off + bendX * t * t * spec.radius;
		const oz = Math.cos(t * 9 + seed * 1.3) * off + bendZ * t * t * spec.radius;
		return [
			spec.x + Math.cos(a) * radius + spec.lean * y + ox,
			base + y,
			spec.z + Math.sin(a) * radius + oz
		];
	};
	const c = new Color();
	for (let r = 0; r < rings.length - 1; r++) {
		for (let s = 0; s < sides; s++) {
			const a = point(r, s);
			const b = point(r, s + 1);
			const d = point(r + 1, s);
			const e = point(r + 1, s + 1);
			// Outward-facing (counter-clockwise from outside) quads between ring r and r + 1.
			for (const [p, ring] of [
				[a, r],
				[d, r + 1],
				[b, r],
				[b, r],
				[d, r + 1],
				[e, r + 1]
			] as const) {
				position.push(...p);
				const t = rings[ring][0];
				c.copy(dark).lerp(top, t * (0.7 + 0.3 * hash(seed + s)));
				c.toArray(colour, colour.length);
				sway.push(t * Math.min(1.2, spec.height / 8), phase);
			}
		}
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
	geometry.setAttribute('aColor', new Float32BufferAttribute(colour, 3));
	geometry.setAttribute('aSway', new Float32BufferAttribute(sway, 2));
	geometry.computeVertexNormals();
	return geometry;
}

/** One merged draw of all trees plus `extra` vegetation geometries (same attributes). */
export function createTrees(uniforms: ValleyUniforms, lowTier: boolean, extra: BufferGeometry[]) {
	const geometries = TREES.map((spec, i) => treeGeometry(spec, i * 3.7 + 1.3, lowTier));
	const material = valleyMaterial(uniforms, { vertexShader: VERTEX, fragmentShader: FRAGMENT });
	const mesh = new Mesh(merge([...geometries, ...extra], VEGETATION_ATTRIBUTES), material);
	mesh.layers.enable(REFLECT_LAYER);
	return mesh;
}
