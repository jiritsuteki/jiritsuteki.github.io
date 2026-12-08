import {
	BufferGeometry,
	CustomBlending,
	Float32BufferAttribute,
	OneFactor,
	ShaderMaterial,
	Vector3,
	ZeroFactor,
	type Color,
	type ShaderMaterialParameters
} from 'three';
import { CLASS, CLASS_PRELUDE } from '../ascii/ascii-shaders';
import { displayColor } from '../color';
import { VALLEY_FOG } from '../timing';

/**
 * Shared valley shading: custom ShaderMaterials (no three lights). Cold moonlight, two lantern
 * point terms, exp2 fog toward VALLEY_FOG plus a low height fog in the valley floor. Every
 * material writes its material class into alpha (see ascii-shaders.ts).
 */

export const FOG_DENSITY = 0.028;
export const LANTERN_COLOURS = ['#ffda66', '#f0a538'] as const;

export interface ValleyUniforms {
	uFogColor: { value: Color };
	uHeightFogColor: { value: Color };
	uFogDensity: { value: number };
	uTime: { value: number };
	uWind: { value: number };
	uLanternPos: { value: Vector3[] };
	uLanternCol: { value: Color[] };
}

export function createValleyUniforms(lanterns: Vector3[]): ValleyUniforms {
	return {
		uFogColor: { value: displayColor(VALLEY_FOG) },
		uHeightFogColor: { value: displayColor('#18232d') },
		uFogDensity: { value: FOG_DENSITY },
		uTime: { value: 0 },
		uWind: { value: 1 },
		uLanternPos: { value: lanterns },
		uLanternCol: { value: LANTERN_COLOURS.map(displayColor) }
	};
}

const COMMON = /* glsl */ `
uniform vec3 uFogColor;
uniform vec3 uHeightFogColor;
uniform float uFogDensity;
uniform float uTime;
uniform float uWind;
uniform vec3 uLanternPos[2];
uniform vec3 uLanternCol[2];
const vec3 MOON_DIR = vec3(-0.36, 0.8, 0.48);
const vec3 MOON_TINT = vec3(0.6, 0.72, 0.95);

float fogAmount(float depth) {
	float d = uFogDensity * depth;
	return clamp(1.0 - exp(-d * d), 0.0, 1.0);
}

/** Exp2 distance fog toward VALLEY_FOG plus a low height fog over the valley floor. */
vec3 applyFog(vec3 col, vec3 world, float depth) {
	float low = (1.0 - smoothstep(-0.6, 2.2, world.y)) * 0.5 * (1.0 - exp(-depth * 0.07));
	col = mix(col, uHeightFogColor, low);
	return mix(col, uFogColor, fogAmount(depth));
}

vec3 moonLight(vec3 n) {
	return (0.55 + 0.9 * max(dot(n, normalize(MOON_DIR)), 0.0)) * mix(vec3(1.0), MOON_TINT, 0.6);
}

vec3 lantern(vec3 p, vec3 n) {
	vec3 sum = vec3(0.0);
	for (int i = 0; i < 2; i++) {
		vec3 d = uLanternPos[i] - p;
		float lam = max(dot(n, normalize(d)), 0.0) * 0.7 + 0.3;
		float flicker = 0.93 + 0.07 * sin(uTime * (7.0 + float(i) * 2.3) + float(i) * 4.0);
		sum += uLanternCol[i] * lam * flicker * 1.7 / (1.0 + dot(d, d) * 0.8);
	}
	return sum;
}
`;

/** Lit static geometry (terrain, rocks, huts): attributes position, normal, aColor. */
export const LIT_VERTEX = /* glsl */ `
attribute vec3 aColor;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	vNormal = normalize(mat3(modelMatrix) * normal);
	vColor = aColor;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

export const LIT_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	vec3 n = normalize(vNormal);
	vec3 col = vColor * moonLight(n) + lantern(vWorld, n) * (vColor * 2.2 + 0.035);
	CLASS_OUT(applyFog(col, vWorld, vDepth), ${CLASS.ground});
}
`;

/** Emissive warm geometry (lantern boxes, hut windows): colour from aColor, warm class. */
export const WARM_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying float vDepth;
void main() {
	float flicker = 0.95 + 0.05 * sin(uTime * 9.0 + vWorld.x * 3.0);
	CLASS_OUT(mix(vColor * flicker, uFogColor, fogAmount(vDepth) * 0.35), ${CLASS.warm});
}
`;

/** Keep-class additive blending: colour One/One, alpha Zero/One (the class underneath stays). */
export const KEEP_CLASS = {
	transparent: true,
	depthWrite: false,
	blending: CustomBlending,
	blendSrc: OneFactor,
	blendDst: OneFactor,
	blendSrcAlpha: ZeroFactor,
	blendDstAlpha: OneFactor
} as const;

export function valleyMaterial(
	uniforms: ValleyUniforms,
	params: ShaderMaterialParameters & { vertexShader: string; fragmentShader: string }
) {
	return new ShaderMaterial({
		...params,
		uniforms: { ...uniforms, ...params.uniforms },
		vertexShader: COMMON + params.vertexShader,
		fragmentShader: CLASS_PRELUDE + COMMON + params.fragmentShader
	});
}

/** Constant-colour `aColor` attribute for a geometry. */
export function paint(geometry: BufferGeometry, colour: Color | ((i: number) => Color)) {
	const count = geometry.attributes.position.count;
	const out = new Float32Array(count * 3);
	for (let i = 0; i < count; i++)
		(typeof colour === 'function' ? colour(i) : colour).toArray(out, i * 3);
	geometry.setAttribute('aColor', new Float32BufferAttribute(out, 3));
	return geometry;
}

/**
 * Merges geometries into one non-indexed geometry with the given attributes (one draw call).
 * The sources are disposed.
 */
export function merge(geometries: BufferGeometry[], names = ['position', 'normal', 'aColor']) {
	const parts = geometries.map((g) => {
		const flat = g.index ? g.toNonIndexed() : g;
		if (flat !== g) g.dispose();
		return flat;
	});
	const merged = new BufferGeometry();
	for (const name of names) {
		const size = parts[0].getAttribute(name).itemSize;
		const total = parts.reduce((n, g) => n + g.getAttribute(name).count * size, 0);
		const data = new Float32Array(total);
		let offset = 0;
		for (const g of parts) {
			const src = g.getAttribute(name).array as Float32Array;
			data.set(src, offset);
			offset += src.length;
		}
		merged.setAttribute(name, new Float32BufferAttribute(data, size));
	}
	for (const g of parts) g.dispose();
	merged.computeBoundingSphere();
	return merged;
}
