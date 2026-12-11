import {
	BufferGeometry,
	CustomBlending,
	Float32BufferAttribute,
	OneFactor,
	ShaderMaterial,
	Vector2,
	Vector3,
	Vector4,
	ZeroFactor,
	type Color,
	type Mesh,
	type PerspectiveCamera,
	type Points,
	type WebGLRenderer,
	type ShaderMaterialParameters
} from 'three';
import { CLASS, CLASS_PRELUDE } from '../ascii/ascii-shaders';
import { displayColor } from '../color';
import { VALLEY_FOG } from '../timing';
import { FALL } from './layout';
import { LANTERN_COLOURS, PALETTE } from './palette';

/**
 * Shared valley shading: custom ShaderMaterials (no three lights). Cold moonlight with a rim
 * term (dark masses, bright ice-blue ridges), two lantern point terms, navy atmosphere (low
 * mist, height haze) and exp2 fog toward VALLEY_FOG. Every material writes its material class
 * into alpha (see ascii-shaders.ts).
 */

export const FOG_DENSITY = 0.028;

/**
 * Soft horizontal fog around the focus (the horse under the follow camera, the landing target
 * before it): beyond `near` the ground, forest and structures melt toward VALLEY_FOG, reaching
 * `max` at `far`. Warm light enters it later (lanterns stay faint but findable). Each knob is
 * [closest zoom, farthest zoom] and follows `uZoom` (fix after Phase 3B): zoomed out, the camera
 * sees ~22 units ahead of the horse while the grass patch reaches ~9.5, so the fog closes in.
 */
export const FOCUS_FOG = { near: [7, 4.5], far: [22, 16], max: [0.8, 0.92] } as const;

/** three.js layer for meshes that appear in the water's planar reflection (also on layer 0). */
export const REFLECT_LAYER = 1;

export interface ValleyUniforms {
	uFogColor: { value: Color };
	uHeightFogColor: { value: Color };
	uFogDensity: { value: number };
	uTime: { value: number };
	uWind: { value: number };
	/** Lantern lights: xyz position, w = light ring radius (the stop's safe zone radius). */
	uLanternPos: { value: Vector4[] };
	uLanternCol: { value: Color[] };
	/** Hut windows: a small warm spill on the hut fronts and nearby rock. */
	uWindowPos: { value: Vector3[] };
	/** Centre (xz) of the focus fog. */
	uFogFocus: { value: Vector2 };
	/** Camera zoom, 0 = closest … 1 = farthest (focus fog reach, grass fade band). */
	uZoom: { value: number };
}

/** One lantern: xyz position, w = light ring radius (the stop's safe zone), and its colour. */
export interface LanternLight {
	pos: Vector4;
	colour: Color;
}

const FAR = new Vector3(0, -1000, 0);
/** Lantern slots in the shaders (unused slots sit far below the world). */
export const LANTERN_SLOTS = 4;
const WINDOW_SLOTS = 2;

export function createValleyUniforms(
	lanterns: LanternLight[],
	windows: Vector3[] = []
): ValleyUniforms {
	return {
		uFogColor: { value: displayColor(VALLEY_FOG) },
		uHeightFogColor: { value: displayColor('#1a2735') },
		uFogDensity: { value: FOG_DENSITY },
		uTime: { value: 0 },
		uWind: { value: 1 },
		uLanternPos: {
			value: Array.from({ length: LANTERN_SLOTS }, (_, i) =>
				lanterns[i] ? lanterns[i].pos.clone() : new Vector4(0, -1000, 0, 1)
			)
		},
		uLanternCol: {
			value: Array.from({ length: LANTERN_SLOTS }, (_, i) =>
				lanterns[i] ? lanterns[i].colour.clone() : displayColor(LANTERN_COLOURS[i])
			)
		},
		uWindowPos: {
			value: Array.from({ length: WINDOW_SLOTS }, (_, i) => windows[i]?.clone() ?? FAR.clone())
		},
		uFogFocus: { value: new Vector2(0, -3) },
		uZoom: { value: 0 }
	};
}

/**
 * Keeps the nearest lanterns and windows in the shader slots when there are more than fit (the
 * village grows with the projects): call with the focus each frame; a no-op while all fit.
 */
export function lightSlots(uniforms: ValleyUniforms, lanterns: LanternLight[], windows: Vector3[]) {
	const lit = lanterns.map((_, i) => i);
	const win = windows.map((_, i) => i);
	return (x: number, z: number) => {
		if (lanterns.length > LANTERN_SLOTS) {
			const d = (i: number) => (lanterns[i].pos.x - x) ** 2 + (lanterns[i].pos.z - z) ** 2;
			lit.sort((a, b) => d(a) - d(b));
			for (let i = 0; i < LANTERN_SLOTS; i++) {
				uniforms.uLanternPos.value[i].copy(lanterns[lit[i]].pos);
				uniforms.uLanternCol.value[i].copy(lanterns[lit[i]].colour);
			}
		}
		if (windows.length > WINDOW_SLOTS) {
			const d = (i: number) => (windows[i].x - x) ** 2 + (windows[i].z - z) ** 2;
			win.sort((a, b) => d(a) - d(b));
			for (let i = 0; i < WINDOW_SLOTS; i++) uniforms.uWindowPos.value[i].copy(windows[win[i]]);
		}
	};
}

/** A display-space hex as a GLSL vec3 literal body ("r, g, b"). */
export function glslColor(hex: string) {
	const c = displayColor(hex);
	return `${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)}`;
}

const f2 = (n: number) => n.toFixed(2);

const COMMON = /* glsl */ `
uniform vec3 uFogColor;
uniform vec3 uHeightFogColor;
uniform float uFogDensity;
uniform float uTime;
uniform float uWind;
uniform vec4 uLanternPos[${LANTERN_SLOTS}];
uniform vec3 uLanternCol[${LANTERN_SLOTS}];
uniform vec3 uWindowPos[${WINDOW_SLOTS}];
uniform vec2 uFogFocus;
uniform float uZoom;
// Cold moon high on the left, a little behind the wall: tops and the edges turned toward it
// catch light, faces toward the camera stay in shadow (dark masses with bright rims).
const vec3 MOON_DIR = vec3(-0.5, 0.78, -0.2);
const vec3 MOON_TINT = vec3(0.6, 0.72, 0.95);
const vec3 ICE = vec3(${glslColor(PALETTE.moon)});
const vec3 SHADOW = vec3(${glslColor(PALETTE.shadow)});
const vec3 HAZE = vec3(${glslColor('#122033')});
const vec3 WINDOW_COL = vec3(${glslColor(PALETTE.amberDeep)});
const vec2 FALL_FOOT = vec2(${f2(FALL.x)}, ${f2(FALL.footZ)});

/** Focus fog amount at a world point; late > 1 pushes it outward (warm light). */
float focusFog(vec3 world, float late) {
	float r = length(world.xz - uFogFocus);
	float fogNear = mix(${f2(FOCUS_FOG.near[0])}, ${f2(FOCUS_FOG.near[1])}, uZoom);
	float fogFar = mix(${f2(FOCUS_FOG.far[0])}, ${f2(FOCUS_FOG.far[1])}, uZoom);
	float fogTop = mix(${f2(FOCUS_FOG.max[0])}, ${f2(FOCUS_FOG.max[1])}, uZoom);
	return smoothstep(fogNear * late, fogFar * late, r) * fogTop;
}

float fogAmount(float depth) {
	float d = uFogDensity * depth;
	return clamp(1.0 - exp(-d * d), 0.0, 1.0);
}

/** 0 at rest, 1 when the transition has thickened the fog fully (p = 1, see index.ts). */
float fogTransition() {
	return clamp((uFogDensity / ${FOG_DENSITY.toFixed(4)} - 1.0) / 3.5, 0.0, 1.0);
}

/**
 * Navy atmosphere: a low mist over the valley floor (taller and denser over the water and the
 * fall's foot), a haze thickening with height on the wall, the focus fog (Phase 3B), then exp2
 * distance fog toward VALLEY_FOG last (so a full fog amount still paints exactly uFogColor at
 * p = 1).
 */
vec3 applyFog(vec3 col, vec3 world, float depth) {
	float reach = 1.0 - exp(-depth * 0.07);
	vec2 f = (world.xz - FALL_FOOT) * vec2(0.42, 0.85);
	float foot = exp(-dot(f, f));
	float low = 1.0 - smoothstep(-0.6, 1.6 + 2.2 * foot, world.y);
	col = mix(col, uHeightFogColor, low * (0.36 + 0.44 * foot) * reach);
	col = mix(col, HAZE, smoothstep(3.0, 16.0, world.y) * 0.45 * reach);
	col = mix(col, uFogColor, focusFog(world, 1.0));
	return mix(col, uFogColor, fogAmount(depth));
}

vec3 moonLight(vec3 n) {
	return (0.55 + 0.9 * max(dot(n, normalize(MOON_DIR)), 0.0)) * mix(vec3(1.0), MOON_TINT, 0.6);
}

/**
 * High-contrast moon shading for solid surfaces. albedo: base colour; v: unit vector toward
 * the eye; rimK 0..1: how strongly ridges and silhouettes facing the moon flare to ice-blue
 * (rock 1, ground less, vegetation faint). Faces away from the moon sit near SHADOW.
 */
vec3 moonShade(vec3 albedo, vec3 n, vec3 v, float rimK) {
	float t = dot(n, normalize(MOON_DIR));
	// Rock albedo luma ≈ 0.15: the side away from the moon goes black (< 0.035, no glyphs), the
	// body ramps 0.05 → 0.12 along the moon direction, faces toward the moon reach ~0.2-0.35.
	float body = 0.3 * smoothstep(-0.55, -0.2, t) + 0.6 * smoothstep(-0.2, 0.45, t);
	float top = 0.9 * smoothstep(0.5, 0.97, t);
	vec3 light = vec3(body) + top * mix(vec3(1.0), MOON_TINT, 0.5);
	// Silhouette band (grazing view) on the moon side only, plus a glint on top ridges.
	float edge = smoothstep(0.55, 0.95, 1.0 - clamp(dot(n, v), 0.0, 1.0));
	float rim = edge * smoothstep(0.1, 0.6, t + 0.25 * n.y);
	float ridge = pow(max(t, 0.0), 8.0) * smoothstep(0.5, 0.95, n.y);
	return SHADOW * 0.5 + albedo * light + ICE * rimK * (rim * 0.4 + ridge * 0.15);
}

/**
 * Lantern light, cut off softly at each lantern's ring radius (w): the visible pool of light
 * is the stop's safe zone. Plus the lit window's small spill.
 */
vec3 lantern(vec3 p, vec3 n) {
	vec3 sum = vec3(0.0);
	for (int i = 0; i < ${LANTERN_SLOTS}; i++) {
		vec3 d = uLanternPos[i].xyz - p;
		float ring = 1.0 - smoothstep(uLanternPos[i].w * 0.72, uLanternPos[i].w, length(d.xz));
		float lam = max(dot(n, normalize(d)), 0.0) * 0.7 + 0.3;
		float flicker = 0.93 + 0.07 * sin(uTime * (7.0 + float(i) * 2.3) + float(i) * 4.0);
		sum += uLanternCol[i] * lam * flicker * ring * 1.5 / (1.0 + dot(d, d) * 0.6);
	}
	for (int i = 0; i < ${WINDOW_SLOTS}; i++) {
		vec3 w = uWindowPos[i] - p;
		float wl = max(dot(n, normalize(w)), 0.0) * 0.8 + 0.2;
		sum += WINDOW_COL * wl * 0.5 / (1.0 + dot(w, w) * 1.4);
	}
	return sum;
}
`;

/**
 * Lit static geometry (terrain, rocks, huts): attributes position, normal, aColor and aSurf
 * (x: plant amount 0..1, class plant above 0.5 else ground/rock; y: rim strength 0..1).
 */
export const LIT_VERTEX = /* glsl */ `
attribute vec3 aColor;
attribute vec2 aSurf;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vSurf;
varying float vDepth;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	vNormal = normalize(mat3(modelMatrix) * normal);
	vColor = aColor;
	vSurf = aSurf;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

/** Moon + rim + lanterns + fog; class from vSurf.x (plant above 0.5, else ground/rock). */
export const LIT_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vSurf;
varying float vDepth;
void main() {
	vec3 n = normalize(vNormal);
	vec3 v = normalize(cameraPosition - vWorld);
	vec3 col = moonShade(vColor, n, v, vSurf.y) + lantern(vWorld, n) * (vColor * 2.4 + 0.03);
	CLASS_OUT(applyFog(col, vWorld, vDepth), vSurf.x > 0.5 ? ${CLASS.plant} : ${CLASS.ground});
}
`;

/** Emissive warm geometry (lantern boxes, hut windows): colour from aColor, warm class. */
export const WARM_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying float vDepth;
void main() {
	float flicker = 0.95 + 0.05 * sin(uTime * 9.0 + vWorld.x * 3.0);
	float fog = max(fogAmount(vDepth) * 0.35, focusFog(vWorld, 1.5) * 0.6);
	CLASS_OUT(mix(vColor * flicker, uFogColor, fog), ${CLASS.warm});
}
`;

/** Faint cold glyph marks (waystone tips): colour from aColor, a slow pulse, sparkle class. */
export const GLYPH_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying float vDepth;
void main() {
	float pulse = 0.8 + 0.2 * sin(uTime * 1.3 + vWorld.x * 0.7 + vWorld.z * 0.4);
	float fog = max(fogAmount(vDepth) * 0.5, focusFog(vWorld, 1.2));
	CLASS_OUT(mix(vColor * pulse, uFogColor, fog), ${CLASS.sparkle});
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

/**
 * A valley module's output: its drawables (geometry + material disposed by the valley) plus
 * optional hooks. `beforeRender` runs every resting frame before the scene goes into sceneRT
 * (e.g. the planar reflection pass); `dispose` frees anything beyond the drawables (render
 * targets, extra textures).
 */
export interface ValleyPart {
	meshes: (Mesh | Points)[];
	beforeRender?(renderer: WebGLRenderer, camera: PerspectiveCamera): void;
	dispose?(): void;
}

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
 * `aSurf` attribute for the lit material: plant amount (class plant above 0.5) and rim
 * strength, constant or per vertex.
 */
export function surface(
	geometry: BufferGeometry,
	value: readonly [plant: number, rim: number] | ((i: number) => readonly [number, number])
) {
	const count = geometry.attributes.position.count;
	const out = new Float32Array(count * 2);
	for (let i = 0; i < count; i++) {
		const [plant, rim] = typeof value === 'function' ? value(i) : value;
		out[i * 2] = plant;
		out[i * 2 + 1] = rim;
	}
	geometry.setAttribute('aSurf', new Float32BufferAttribute(out, 2));
	return geometry;
}

/** Attribute set of the lit/warm materials (for `merge`). */
export const LIT_ATTRIBUTES = ['position', 'normal', 'aColor', 'aSurf'];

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
