import {
	BufferGeometry,
	DoubleSide,
	Float32BufferAttribute,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	Points
} from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { valleyMaterial, type ValleyUniforms } from './materials';
import { GRASS, HUT_RADIUS, HUTS, ROCKS, TREES, wallFootZ } from './layout';
import { glslColor, PALETTE } from './palette';
import { heightAt, waterSdf } from './terrain';

/**
 * Foreground grass (Phase 2.5): tens of thousands of thin tapered blades in ONE instanced draw
 * (InstancedBufferGeometry: a 4-segment blade, per-instance root + height/width/yaw/seed), plant
 * class. Two layers (short dense undergrowth, taller blades over it), dark emerald roots to
 * lighter tips inside the palette band, wind in the vertex shader (uWind 0 freezes it). Covers
 * the slope from GRASS.z0 to GRASS.z1 (plus a narrow apron beyond for the portrait frame) and the
 * shore band between the water and the walls, never the water, rocks, tree trunks or huts. Plus sparse blue/white sparkle points (sparkle class).
 */

const COUNT = { desktop: 32000, low: 8000 };
const SPARKS = { desktop: 520, low: 180 };

const GRASS_VERTEX = /* glsl */ `
attribute vec3 aRoot;
attribute vec4 aBlade;
varying float vT;
varying float vShade;
varying float vTone;
varying vec3 vWorld;
varying float vDepth;
void main() {
	float t = position.y;
	float h = aBlade.x;
	float seed = aBlade.w;
	vec2 side = vec2(cos(aBlade.z), sin(aBlade.z));
	vec2 face = vec2(-side.y, side.x);
	vec3 p = aRoot;
	p.xz += side * position.x * aBlade.y * (1.0 - t);
	p.y += t * h;
	// Static curl plus wind; the bend grows toward the tip.
	float curl = (fract(seed * 7.13) - 0.5) * 0.7 * h;
	float gust = 0.55 + 0.45 * sin(aRoot.x * 0.3 - uTime * 0.8);
	float sway = sin(uTime * 1.6 + aRoot.x * 0.8 + aRoot.z * 0.55 + seed * 2.0);
	vec2 wind = vec2(sway, 0.35 * cos(uTime * 1.2 + aRoot.z + seed)) * gust * 0.18 * h * uWind;
	p.xz += (face * curl + wind) * t * t;
	vT = t;
	vShade = 0.78 + 0.4 * fract(seed * 13.7);
	vTone = fract(seed * 3.31);
	vWorld = p;
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const GRASS_FRAGMENT = /* glsl */ `
varying float vT;
varying float vShade;
varying float vTone;
varying vec3 vWorld;
varying float vDepth;
const vec3 EM_DARK = ${glslColor(PALETTE.emeraldDark)};
const vec3 EM_LIGHT = ${glslColor(PALETTE.emeraldLight)};
void main() {
	vec3 root = EM_DARK * 0.4;
	vec3 tip = mix(EM_DARK, EM_LIGHT, 0.5 + 0.6 * vTone);
	vec3 base = mix(root, tip, smoothstep(0.0, 1.0, vT)) * vShade;
	// Deep blue-green overall; the far half (toward the water) sinks darker and bluer still.
	float far = 1.0 - smoothstep(0.5, 4.0, vWorld.z);
	base = mix(base, base * vec3(0.62, 0.78, 1.15), 0.3 + far * 0.5);
	vec3 up = vec3(0.0, 1.0, 0.0);
	vec3 col = base * moonLight(up) * 0.85 + lantern(vWorld, up) * (base + 0.02);
	CLASS_OUT(applyFog(col, vWorld, vDepth), ${CLASS.plant});
}
`;

const SPARK_VERTEX = /* glsl */ `
attribute float aSeed;
varying float vGlow;
void main() {
	vGlow = 0.55 + 0.45 * sin(uTime * (1.2 + aSeed * 2.0) + aSeed * 40.0);
	gl_PointSize = 2.0 + floor(aSeed * 1.99);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SPARK_FRAGMENT = /* glsl */ `
varying float vGlow;
void main() {
	vec3 col = mix(vec3(0.35, 0.6, 1.0), vec3(0.85, 0.93, 1.0), vGlow * vGlow * 0.6);
	CLASS_OUT(col * (0.5 + 0.5 * vGlow), ${CLASS.sparkle});
}
`;

function hash(i: number, k: number) {
	const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
	return s - Math.floor(s);
}

const smooth01 = (t: number) => {
	const x = Math.min(1, Math.max(0, t));
	return x * x * (3 - 2 * x);
};

/**
 * Sampling area: the slope rectangle plus the shore band behind it (down to the wall foot), and a
 * narrow apron past GRASS.z1: the portrait camera sees the slope down to z ≈ 11.
 */
const AREA = { zMin: -4.2, zMax: GRASS.z1 + 4.5, halfWidth: Math.min(GRASS.halfWidth, 11.5) };
const APRON_HALF_WIDTH = 4.5;

/**
 * Where grass may grow; returns a 0..1 height factor (0 = no grass). Slope band (narrower toward
 * the camera, where the frame is narrower), shore band only near the water, never in it, and
 * never on rock / trunk / hut footprints or steep wall faces.
 */
function grassAt(x: number, z: number): number {
	// Cheap bounds and footprints first: this runs for every candidate while the valley builds
	// (during the dive), so the noise lookups come last.
	const shore = z < GRASS.z0;
	if (z > GRASS.z1) {
		if (Math.abs(x) > APRON_HALF_WIDTH) return 0;
	} else if (!shore) {
		const k = (z - GRASS.z0) / (GRASS.z1 - GRASS.z0);
		if (Math.abs(x) > AREA.halfWidth - 3 * k) return 0;
	} else if (z < wallFootZ(x) + 0.45) return 0;
	for (const r of ROCKS) if (r.r > 0 && Math.hypot(x - r.x, z - r.z) < r.r * 0.9) return 0;
	for (const t of TREES) if (Math.hypot(x - t.x, z - t.z) < t.radius * 0.35) return 0;
	for (const hut of HUTS) if (Math.hypot(x - hut.x, z - hut.z) < HUT_RADIUS) return 0;
	const w = waterSdf(x, z);
	if (w < 0.15 || (shore && w > 1.6)) return 0;
	if (shore) {
		// Only the shore band can reach the steep wall faces (the slope's gradient stays < 1).
		const e = 0.15;
		const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
		const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
		if (Math.hypot(gx, gz) > 1.3) return 0;
	}
	// Shorter at the waterline.
	return 0.45 + 0.55 * smooth01((w - 0.15) / 0.7);
}

/** One blade: 4 segments, x = side (−1..1), y = height fraction t. 9 vertices, 7 triangles. */
function bladeGeometry() {
	const geometry = new InstancedBufferGeometry();
	const levels = [0, 0.3, 0.58, 0.82];
	const position: number[] = [];
	for (const t of levels) position.push(-1, t, 0, 1, t, 0);
	position.push(0, 1, 0);
	const index: number[] = [];
	for (let i = 0; i < levels.length - 1; i++) {
		const a = i * 2;
		index.push(a, a + 1, a + 3, a, a + 3, a + 2);
	}
	const top = (levels.length - 1) * 2;
	index.push(top, top + 1, top + 2);
	geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
	geometry.setIndex(index);
	return geometry;
}

export function createGrass(uniforms: ValleyUniforms, lowTier: boolean) {
	const blades = lowTier ? COUNT.low : COUNT.desktop;
	const root = new Float32Array(blades * 3);
	const blade = new Float32Array(blades * 4);
	// A share of the blades goes to a central band (both framings look there; portrait sees
	// little else), so the centre reads densest; a mixture of widths keeps the falloff smooth.
	// Low tier (mostly portrait phones) keeps nearly all of its blades in the centre, and draws
	// them a little larger (its scene target is 0.66 resolution).
	const central = lowTier ? 0.85 : 0.3;
	const size = lowTier ? 1.35 : 1;
	let n = 0;
	for (let i = 0; n < blades && i < blades * 8; i++) {
		const span = hash(i, 8) < central ? 0.2 + 0.3 * hash(i, 9) : 1;
		const x = (hash(i, 1) * 2 - 1) * AREA.halfWidth * span;
		const z = AREA.zMin + hash(i, 2) * (AREA.zMax - AREA.zMin);
		const grow = grassAt(x, z);
		if (grow === 0) continue;
		const tall = hash(i, 3) < 0.35;
		const h = (tall ? 0.22 + hash(i, 4) * 0.18 : 0.1 + hash(i, 4) * 0.11) * grow * size;
		const width = (0.016 + hash(i, 5) * 0.014) * size;
		root.set([x, heightAt(x, z) - 0.02, z], n * 3);
		blade.set([h, width, hash(i, 6) * Math.PI, hash(i, 7)], n * 4);
		n++;
	}
	const geometry = bladeGeometry();
	geometry.setAttribute('aRoot', new InstancedBufferAttribute(root.subarray(0, n * 3), 3));
	geometry.setAttribute('aBlade', new InstancedBufferAttribute(blade.subarray(0, n * 4), 4));
	geometry.instanceCount = n;
	const grass = new Mesh(
		geometry,
		valleyMaterial(uniforms, {
			vertexShader: GRASS_VERTEX,
			fragmentShader: GRASS_FRAGMENT,
			side: DoubleSide
		})
	);
	// Instances live outside the base blade's bounds.
	grass.frustumCulled = false;

	// Sparkles: sparse blue/white dots between the blades.
	const count = lowTier ? SPARKS.low : SPARKS.desktop;
	const sp = new Float32Array(count * 3);
	const seeds = new Float32Array(count);
	let m = 0;
	for (let i = 0; m < count && i < count * 8; i++) {
		const span = hash(i, 15) < central ? 0.2 + 0.3 * hash(i, 16) : 1;
		const x = (hash(i, 11) * 2 - 1) * AREA.halfWidth * span;
		// Biased toward the camera: the near band carries most of the blue points.
		const z = GRASS.z0 + Math.sqrt(hash(i, 12)) * (AREA.zMax - GRASS.z0);
		if (grassAt(x, z) === 0) continue;
		sp.set([x, heightAt(x, z) + 0.04 + hash(i, 13) * 0.2, z], m * 3);
		seeds[m] = hash(i, 14);
		m++;
	}
	const sparkGeometry = new BufferGeometry();
	sparkGeometry.setAttribute('position', new Float32BufferAttribute(sp.subarray(0, m * 3), 3));
	sparkGeometry.setAttribute('aSeed', new Float32BufferAttribute(seeds.subarray(0, m), 1));
	const sparks = new Points(
		sparkGeometry,
		valleyMaterial(uniforms, { vertexShader: SPARK_VERTEX, fragmentShader: SPARK_FRAGMENT })
	);
	sparks.frustumCulled = false;
	return { grass, sparks };
}
