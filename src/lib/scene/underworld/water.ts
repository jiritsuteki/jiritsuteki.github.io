import { BufferGeometry, Float32BufferAttribute, Mesh, type Color } from 'three';
import { displayColor } from '../color';
import { PLUNGE, WATER_LOBES, WATER_Y } from './layout';
import {
	KEEP_CLASS,
	REFLECT_LAYER,
	valleyMaterial,
	type ValleyPart,
	type ValleyUniforms
} from './materials';
import type { NavGrid } from './nav-grid';
import type { RippleUniforms } from './ripples';
import { createWaterSurface } from './water-surface';
import { createWaterfall } from './waterfall';

/**
 * Valley water: the waterfall (layered dithered curtains + GPU particles, `waterfall.ts`), the
 * mirrored water surface with foam and planar reflection (`water-surface.ts`, `reflection.ts`),
 * and one merged billboard draw for the mist (a burst at the plunge, a drifting veil over the
 * water) and the lantern halos: camera-facing soft quads, additive keep-class blending, no depth
 * write, all motion in the vertex shader.
 */

const BILLBOARD_VERTEX = /* glsl */ `
attribute vec3 aCentre;
attribute vec2 aCorner;
attribute vec3 aColor;
attribute vec4 aParams; // size, seed, drift, burst
varying vec2 vCorner;
varying vec3 vColor;
varying float vDepth;
void main() {
	vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
	vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
	vec3 c = aCentre;
	float seed = aParams.y;
	float drift = aParams.z;
	float burst = aParams.w;
	float size = aParams.x;
	// Veil: slow wander and rise; halos (drift 0) stay put.
	float slow = fract(uTime * 0.025 + seed);
	c.x += sin(uTime * 0.19 + seed * 6.28) * 0.7 * drift;
	c.y += (slow - 0.5) * 1.2 * drift;
	c.z += cos(uTime * 0.13 + seed * 3.1) * 0.4 * drift;
	// Burst: billows up, out and across the water from the plunge, growing as it fades. Each
	// puff has its own rise (some climb the sides of the fall) and reach (some drift forward).
	float life = fract(uTime * 0.09 + seed);
	float rise = mix(0.3, 2.8, fract(seed * 7.31));
	float reach = mix(0.2, 2.8, fract(seed * 3.77));
	c += vec3((seed - 0.5) * 3.4, rise, reach) * life * burst;
	size *= 1.0 + 1.5 * life * burst;
	vec3 p = c + (right * aCorner.x + up * aCorner.y) * size;
	vCorner = aCorner;
	float fadeVeil = mix(1.0, sin(slow * 3.14159), drift);
	float fadeBurst = mix(1.0, sin(life * 3.14159), burst);
	vColor = aColor * fadeVeil * fadeBurst;
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const BILLBOARD_FRAGMENT = /* glsl */ `
varying vec2 vCorner;
varying vec3 vColor;
varying float vDepth;
void main() {
	float a = 1.0 - smoothstep(0.05, 1.0, length(vCorner));
	KEEP_OUT(vColor * a * a * (1.0 - fogAmount(vDepth) * 0.6));
}
`;

function hash(i: number, k: number) {
	const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
	return s - Math.floor(s);
}

export interface Billboard {
	centre: { x: number; y: number; z: number };
	size: number;
	colour: Color;
	strength: number;
	seed: number;
	drift: number;
	/** 1 = mist burst cycle at the plunge (rise, grow, fade); default 0. */
	burst?: number;
}

function mistBillboards(lowTier: boolean): Billboard[] {
	const colour = displayColor('#b4c8dc');
	const main = WATER_LOBES[0];
	// Big soft cloud around the foot, spread over the fall's full width at the water.
	const burst = Array.from({ length: lowTier ? 36 : 64 }, (_, i): Billboard => {
		const a = hash(i, 7) * Math.PI * 2;
		const r = Math.sqrt(hash(i, 8));
		return {
			centre: {
				x: PLUNGE.x + Math.cos(a) * r * PLUNGE.rx * 1.3,
				y: WATER_Y + 0.1 + hash(i, 9) * 1.1,
				z: PLUNGE.z + Math.sin(a) * r * PLUNGE.rz
			},
			size: 1.2 + hash(i, 10) * 1.8,
			colour,
			strength: 0.02 + hash(i, 11) * 0.032,
			seed: hash(i, 12),
			drift: 0,
			burst: 1
		};
	});
	// Veil drifting across the water, denser toward the fall.
	const veil = Array.from({ length: lowTier ? 30 : 50 }, (_, i): Billboard => {
		const r = Math.sqrt(hash(i, 1));
		const a = hash(i, 2) * Math.PI * 2;
		const toFall = hash(i, 13) * 0.6;
		return {
			centre: {
				x: main.x + Math.cos(a) * r * main.rx * 1.05 * (1 - toFall * 0.5),
				y: WATER_Y + 0.3 + hash(i, 3) * 1.4,
				z: main.z - 0.4 - toFall * 1.2 + Math.sin(a) * r * main.rz * 1.1
			},
			size: 1.1 + hash(i, 4) * 1.8,
			colour,
			strength: 0.018 + hash(i, 5) * 0.026,
			seed: hash(i, 6),
			drift: 1
		};
	});
	return [...burst, ...veil];
}

/** Each light gets two soft glows: a tight core and a wide faint bleed into the fog. */
function warmGlows(halos: Billboard[]): Billboard[] {
	return halos.flatMap((h) => [
		{ ...h, size: h.size * 1.1, strength: h.strength * 0.55 },
		{ ...h, size: h.size * 3.2, strength: h.strength * 0.18 }
	]);
}

function billboardMesh(uniforms: ValleyUniforms, items: Billboard[]) {
	const quad = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
	const centre = new Float32Array(items.length * 18);
	const corner = new Float32Array(items.length * 12);
	const colour = new Float32Array(items.length * 18);
	const params = new Float32Array(items.length * 24);
	items.forEach((item, k) => {
		for (let v = 0; v < 6; v++) {
			const o = k * 6 + v;
			centre.set([item.centre.x, item.centre.y, item.centre.z], o * 3);
			corner.set([quad[v * 2], quad[v * 2 + 1]], o * 2);
			const s = item.strength;
			colour.set([item.colour.r * s, item.colour.g * s, item.colour.b * s], o * 3);
			params.set([item.size, item.seed, item.drift, item.burst ?? 0], o * 4);
		}
	});
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(centre, 3));
	geometry.setAttribute('aCentre', new Float32BufferAttribute(centre, 3));
	geometry.setAttribute('aCorner', new Float32BufferAttribute(corner, 2));
	geometry.setAttribute('aColor', new Float32BufferAttribute(colour, 3));
	geometry.setAttribute('aParams', new Float32BufferAttribute(params, 4));
	const mesh = new Mesh(
		geometry,
		valleyMaterial(uniforms, {
			...KEEP_CLASS,
			vertexShader: BILLBOARD_VERTEX,
			fragmentShader: BILLBOARD_FRAGMENT
		})
	);
	mesh.frustumCulled = false;
	mesh.renderOrder = 2;
	// Halos and mist also glow in the water's reflection.
	mesh.layers.enable(REFLECT_LAYER);
	return mesh;
}

export function createWater(
	uniforms: ValleyUniforms,
	options: {
		lowTier: boolean;
		halos: Billboard[];
		/** Extra drifting mist (Phase 3A: low fog along the forest edge). */
		mist: Billboard[];
		grid: NavGrid;
		ripples: RippleUniforms;
	}
): ValleyPart {
	const fall = createWaterfall(uniforms, options.lowTier);
	const surface = createWaterSurface(uniforms, options.lowTier, options.grid, options.ripples);
	const boards = billboardMesh(uniforms, [
		...mistBillboards(options.lowTier),
		...options.mist,
		...warmGlows(options.halos)
	]);
	return {
		meshes: [...fall.meshes, ...surface.meshes, boards],
		beforeRender: surface.beforeRender,
		dispose: surface.dispose
	};
}
