import {
	BufferGeometry,
	DataTexture,
	DataUtils,
	DoubleSide,
	Float32BufferAttribute,
	HalfFloatType,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	LinearFilter,
	Mesh,
	Points,
	RedFormat,
	UnsignedByteType,
	Vector2,
	Vector3,
	Vector4,
	type PerspectiveCamera
} from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { valleyMaterial, type ValleyPart, type ValleyUniforms } from './materials';
import type { NavGrid } from './nav-grid';
import { glslColor, PALETTE } from './palette';
import { smooth01 } from './terrain';

/**
 * Grass (Phase 3A): the Phase 2.5 blades (one instanced draw, 4-segment tapered blade, two
 * layers, wind in the vertex shader, plant class) with the same budget (32k desktop / 8k low), but
 * no longer pinned to the heart: the blades live in a TILE × TILE patch that wraps around the
 * visible ground (toroidal: each blade sits at its fixed world lattice point nearest the focus,
 * so nothing slides as the camera moves). Ground height and a grow mask (no grass in water, on
 * paths, under rocks / trunks / houses, on steep wall faces, deep in the forest) come from the
 * nav grid as two small textures. The patch's soft round edge and masked spots shrink blades to
 * nothing.
 * Plus sparse blue/white sparkle points (sparkle class), wrapped the same way.
 */

const COUNT = { desktop: 32000, low: 8000 };
const SPARKS = { desktop: 520, low: 180 };
const TILE = { desktop: 20, low: 16 };

const WRAP = /* glsl */ `
uniform sampler2D uHeightTex;
uniform sampler2D uGrowTex;
uniform vec4 uGridBox;
uniform vec3 uFocus;
/**
 * World xz of a lattice point (tile-local xz) wrapped to the patch around the focus. The patch
 * fades radially (Phase 3B): toward 95 % of its inner circle blades shrink to nothing and darken
 * to the bare ground's tone, so no square corner or straight edge ever shows. The fade starts at
 * 55 % at the closest zoom and at 28 % at the farthest (uZoom), where the whole patch is in view
 * and the focus fog closes in over its rim.
 */
vec2 wrapped(vec2 local, out float edge) {
	float T = uFocus.z;
	vec2 rel = mod(local - uFocus.xy + 0.5 * T, T) - 0.5 * T;
	edge = 1.0 - smoothstep(mix(0.275, 0.14, uZoom) * T, 0.475 * T, length(rel));
	return uFocus.xy + rel;
}
vec2 gridUv(vec2 xz) {
	return (xz - uGridBox.xy) * uGridBox.zw;
}
`;

const GRASS_VERTEX = /* glsl */ `
${WRAP}
attribute vec3 aRoot;
attribute vec4 aBlade;
varying float vT;
varying float vShade;
varying float vTone;
varying float vEdge;
varying vec3 vWorld;
varying float vDepth;
void main() {
	float edge;
	vec2 xz = wrapped(aRoot.xz, edge);
	vEdge = edge;
	vec2 uv = gridUv(xz);
	float t = position.y;
	float h = aBlade.x * texture2D(uGrowTex, uv).r * edge;
	float seed = aBlade.w;
	vec2 side = vec2(cos(aBlade.z), sin(aBlade.z));
	vec2 face = vec2(-side.y, side.x);
	vec3 root = vec3(xz.x, texture2D(uHeightTex, uv).r - 0.02, xz.y);
	vec3 p = root;
	p.xz += side * position.x * aBlade.y * (1.0 - t);
	p.y += t * h;
	// Static curl plus wind; the bend grows toward the tip.
	float curl = (fract(seed * 7.13) - 0.5) * 0.7 * h;
	float gust = 0.55 + 0.45 * sin(root.x * 0.3 - uTime * 0.8);
	float sway = sin(uTime * 1.6 + root.x * 0.8 + root.z * 0.55 + seed * 2.0);
	vec2 wind = vec2(sway, 0.35 * cos(uTime * 1.2 + root.z + seed)) * gust * 0.18 * h * uWind;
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
varying float vEdge;
varying vec3 vWorld;
varying float vDepth;
const vec3 EM_DARK = ${glslColor(PALETTE.emeraldDark)};
const vec3 EM_LIGHT = ${glslColor(PALETTE.emeraldLight)};
void main() {
	vec3 root = EM_DARK * 0.4;
	vec3 tip = mix(EM_DARK, EM_LIGHT, 0.5 + 0.6 * vTone);
	vec3 base = mix(root, tip, smoothstep(0.0, 1.0, vT)) * vShade;
	// Toward the patch rim the shrinking blades also darken to the root (bare ground) tone.
	base = mix(root, base, vEdge);
	// Deep blue-green overall; the heart's far half (toward the pool) sinks darker and bluer.
	float far = 1.0 - smoothstep(0.5, 4.0, vWorld.z);
	base = mix(base, base * vec3(0.62, 0.78, 1.15), 0.3 + far * 0.5);
	vec3 up = vec3(0.0, 1.0, 0.0);
	vec3 col = base * moonLight(up) * 0.85 + lantern(vWorld, up) * (base + 0.02);
	CLASS_OUT(applyFog(col, vWorld, vDepth), ${CLASS.plant});
}
`;

const SPARK_VERTEX = /* glsl */ `
${WRAP}
attribute float aSeed;
varying float vGlow;
varying float vEdge;
varying vec3 vWorld;
varying float vDepth;
void main() {
	float edge;
	vec2 xz = wrapped(position.xz, edge);
	vec2 uv = gridUv(xz);
	float grow = texture2D(uGrowTex, uv).r;
	vec3 p = vec3(xz.x, texture2D(uHeightTex, uv).r + 0.04 + aSeed * 0.2, xz.y);
	vGlow = 0.55 + 0.45 * sin(uTime * (1.2 + aSeed * 2.0) + aSeed * 40.0);
	vEdge = edge;
	vWorld = p;
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	// Sparks dim out across the patch's fade band instead of stopping at a hard ring.
	gl_PointSize = grow > 0.3 && edge > 0.05 ? 2.0 + floor(aSeed * 1.99) : 0.0;
	gl_Position = projectionMatrix * view;
}
`;

const SPARK_FRAGMENT = /* glsl */ `
varying float vGlow;
varying float vEdge;
varying vec3 vWorld;
varying float vDepth;
void main() {
	vec3 col = mix(vec3(0.35, 0.6, 1.0), vec3(0.85, 0.93, 1.0), vGlow * vGlow * 0.6);
	CLASS_OUT(applyFog(col * (0.5 + 0.5 * vGlow) * vEdge, vWorld, vDepth), ${CLASS.sparkle});
}
`;

function hash(i: number, k: number) {
	const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
	return s - Math.floor(s);
}

/** Grow factor per grid sample (0 = no grass), shorter at the waterline. */
function growMask(g: NavGrid) {
	const data = new Uint8Array(g.cols * g.rows);
	for (let j = 0; j < g.rows; j++) {
		for (let i = 0; i < g.cols; i++) {
			const k = j * g.cols + i;
			const w = g.water[k];
			if (w < 0.15 || g.blocked[k] || g.path[k] < 0.2) continue;
			const l = g.height[Math.max(0, i - 1) + j * g.cols];
			const r = g.height[Math.min(g.cols - 1, i + 1) + j * g.cols];
			const d = g.height[i + Math.max(0, j - 1) * g.cols];
			const u = g.height[i + Math.min(g.rows - 1, j + 1) * g.cols];
			if (Math.hypot(r - l, u - d) / (2 * g.step) > 1.3) continue;
			const forest = 1 - smooth01((g.walk[k] - 0.7) / 0.8);
			const path = smooth01((g.path[k] - 0.2) / 0.6);
			const grow = (0.45 + 0.55 * smooth01((w - 0.15) / 0.7)) * forest * (0.4 + 0.6 * path);
			data[k] = Math.round(Math.min(1, grow) * 255);
		}
	}
	return data;
}

function gridTextures(g: NavGrid) {
	const half = new Uint16Array(g.cols * g.rows);
	for (let k = 0; k < half.length; k++) half[k] = DataUtils.toHalfFloat(g.height[k]);
	const height = new DataTexture(half, g.cols, g.rows, RedFormat, HalfFloatType);
	const grow = new DataTexture(growMask(g), g.cols, g.rows, RedFormat, UnsignedByteType);
	for (const t of [height, grow]) {
		t.minFilter = LinearFilter;
		t.magFilter = LinearFilter;
		t.unpackAlignment = 1;
		t.needsUpdate = true;
	}
	// Texel centres on the grid samples.
	const s = g.step;
	const box = new Vector4(g.x0 - s / 2, g.z0 - s / 2, 1 / (g.cols * s), 1 / (g.rows * s));
	return { height, grow, box };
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

export function createGrass(uniforms: ValleyUniforms, lowTier: boolean, grid: NavGrid): ValleyPart {
	const T = lowTier ? TILE.low : TILE.desktop;
	const textures = gridTextures(grid);
	const focus = { value: new Vector3(0, 0, T) };
	const shared = {
		uHeightTex: { value: textures.height },
		uGrowTex: { value: textures.grow },
		uGridBox: { value: textures.box },
		uFocus: focus
	};
	const blades = lowTier ? COUNT.low : COUNT.desktop;
	const root = new Float32Array(blades * 3);
	const blade = new Float32Array(blades * 4);
	// Low tier (mostly portrait phones) draws its blades a little larger (0.66 scene target).
	const size = lowTier ? 1.35 : 1;
	for (let i = 0; i < blades; i++) {
		const tall = hash(i, 3) < 0.35;
		const h = (tall ? 0.22 + hash(i, 4) * 0.18 : 0.1 + hash(i, 4) * 0.11) * size;
		root.set([hash(i, 1) * T, 0, hash(i, 2) * T], i * 3);
		blade.set([h, (0.016 + hash(i, 5) * 0.014) * size, hash(i, 6) * Math.PI, hash(i, 7)], i * 4);
	}
	const geometry = bladeGeometry();
	geometry.setAttribute('aRoot', new InstancedBufferAttribute(root, 3));
	geometry.setAttribute('aBlade', new InstancedBufferAttribute(blade, 4));
	geometry.instanceCount = blades;
	const grass = new Mesh(
		geometry,
		valleyMaterial(uniforms, {
			vertexShader: GRASS_VERTEX,
			fragmentShader: GRASS_FRAGMENT,
			side: DoubleSide,
			uniforms: shared
		})
	);
	// Instances live outside the base blade's bounds.
	grass.frustumCulled = false;

	const count = lowTier ? SPARKS.low : SPARKS.desktop;
	const sp = new Float32Array(count * 3);
	const seeds = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		sp.set([hash(i, 11) * T, 0, hash(i, 12) * T], i * 3);
		seeds[i] = hash(i, 14);
	}
	const sparkGeometry = new BufferGeometry();
	sparkGeometry.setAttribute('position', new Float32BufferAttribute(sp, 3));
	sparkGeometry.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1));
	const sparks = new Points(
		sparkGeometry,
		valleyMaterial(uniforms, {
			vertexShader: SPARK_VERTEX,
			fragmentShader: SPARK_FRAGMENT,
			uniforms: shared
		})
	);
	sparks.frustumCulled = false;

	const ray = new Vector3();
	const hit = new Vector2();
	return {
		meshes: [grass, sparks],
		beforeRender(_renderer, camera: PerspectiveCamera) {
			// The patch's near edge sits just past where the screen's bottom edge meets the
			// ground; the rest reaches as far up the screen as the patch allows.
			ray.set(0, -1, 0.5).unproject(camera).sub(camera.position);
			const groundY = 0.8;
			const c = camera.position;
			if (ray.y < -1e-4) {
				const t = (groundY - c.y) / ray.y;
				hit.set(c.x + ray.x * t, c.z + ray.z * t);
			} else hit.set(c.x, c.z);
			ray.set(0, 0, -1).applyQuaternion(camera.quaternion);
			const len = Math.hypot(ray.x, ray.z) || 1;
			const reach = T / 2 - 1.5;
			focus.value.set(hit.x + (ray.x / len) * reach, hit.y + (ray.z / len) * reach, T);
		},
		dispose() {
			textures.height.dispose();
			textures.grow.dispose();
		}
	};
}
