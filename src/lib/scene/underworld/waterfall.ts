import {
	BufferGeometry,
	Float32BufferAttribute,
	Mesh,
	Points,
	Sphere,
	Vector2,
	Vector3,
	type WebGLRenderer
} from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { FALL, WATER_Y } from './layout';
import { REFLECT_LAYER, valleyMaterial, type ValleyUniforms } from './materials';

/**
 * Waterfall: two layered noise-warped curtains (one draw) plus GPU particles falling along
 * them and bursting into spray at the base (one `Points` draw). Both are positioned entirely in
 * the vertex shader from `uTime` + per-vertex seeds; nothing animates on the CPU, so a frozen
 * `uTime` (reduced motion) leaves one static frame.
 *
 * Class approach for the curtains: the material class lives in sceneRT alpha, so a blended
 * (translucent) mesh could not both blend its colour and write its own class. The curtains are
 * therefore drawn OPAQUE with class water (5) and get their translucency from per-pixel coverage:
 * a flowing noise density is compared against interleaved-gradient-noise dither and the pixel is
 * either water or discarded (showing the darker sheet / rock behind). At full resolution this
 * reads as fine white spray grain with dark gaps, which is exactly the glyph look the ASCII pass
 * builds on (it adds flow streaks and sparkle glyphs on class-5 pixels).
 *
 * Cost (Phase 3A): two sheets instead of three, front faces only, the low-frequency noise
 * (edge wander, ragged lip, sideways warp) evaluated per vertex instead of per pixel, drawn
 * after the opaque rock (renderOrder 1) so pixels hidden by the ledge fail the depth test, and
 * real world-space bounds so the follow camera culls the fall when it looks elsewhere.
 */

const f = (n: number) => n.toFixed(4);

/** Shared GLSL value noise (also used by the water surface). */
export const WATER_NOISE = /* glsl */ `
float h21(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float n21(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + 1.0), f.x), f.y);
}
`;

/**
 * The fall's path, shared by curtains and particles. s runs 0 (lip) → 1 (water) linearly along
 * the arc; the drop is s² and the forward reach is linear in s, i.e. a projectile arc: the water
 * leaves the lip almost horizontally and ends nearly vertical at `FALL.footZ`.
 */
const FALL_PATH = /* glsl */ `
const float FALL_X = ${f(FALL.x)};
const float FALL_LIP_Y = ${f(FALL.lipY)};
const float FALL_LIP_Z = ${f(FALL.lipZ)};
const float FALL_FOOT_Z = ${f(FALL.footZ)};
const float FALL_HALF_W = ${f(FALL.halfWidth)};
const float WATER_LEVEL = ${f(WATER_Y)};
vec3 fallPoint(float u, float s, float ahead) {
	float d = s * s;
	float y = mix(FALL_LIP_Y, WATER_LEVEL, d);
	float z = FALL_LIP_Z + 0.05 + (FALL_FOOT_Z - FALL_LIP_Z - 0.05) * s + ahead;
	float x = FALL_X + u * FALL_HALF_W * (1.22 + 0.5 * d);
	return vec3(x, y, z);
}
`;

const CURTAIN_VERTEX = /* glsl */ `
${FALL_PATH}
${WATER_NOISE}
varying vec2 vParam;
varying float vLayer;
varying float vDepth;
varying vec3 vLow;
void main() {
	// position = (u across -1..1, s along the arc 0..1, layer 0 back / 2 front)
	float u = position.x;
	float s = position.y;
	float layer = position.z;
	float widthK = 1.08 - layer * 0.08;
	float ahead = -0.22 + layer * 0.22;
	// Slow billow: the sheet breathes forward/back more as it falls.
	ahead += 0.12 * s * sin(s * 7.0 - uTime * 1.7 + u * 2.3 + layer * 1.9);
	vec3 p = fallPoint(u * widthK, s, ahead);
	p.x += 0.08 * s * sin(s * 5.0 - uTime * 1.1 + layer * 2.7);
	vParam = vec2(u, s);
	vLayer = layer;
	// Low-frequency noise per vertex (interpolated): sideways warp, edge wander, lip tongues.
	float t = uTime;
	vLow = vec3(
		(n21(vec2(s * 2.5 - t * 0.6, layer * 3.1)) - 0.5) * 0.4,
		n21(vec2(s * 4.0 - t * 0.7, layer * 11.0 + u * 1.5)),
		n21(vec2(u * 5.0 + layer * 3.0, t * 0.3))
	);
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const CURTAIN_FRAGMENT = /* glsl */ `
${WATER_NOISE}
varying vec2 vParam;
varying float vLayer;
varying float vDepth;
varying vec3 vLow;
/** Interleaved gradient noise: well-spread per-pixel threshold for the coverage dither. */
float ign(vec2 p) {
	return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
void main() {
	float u = vParam.x;
	float s = vParam.y;
	float L = vLayer;
	float t = uTime;
	// Pattern scrolls down the arc; the front sheets run a little faster.
	float flow = s * 3.2 - t * (1.05 + 0.22 * L);
	float wu = u + vLow.x;
	float streak = n21(vec2(wu * (9.0 + L * 5.0) + L * 17.0, flow * 1.5)) * 0.62
		+ n21(vec2(wu * (24.0 + L * 6.0), flow * 3.1 + L * 5.0)) * 0.38;
	float clump = n21(vec2(wu * 3.2 + L * 7.0, flow * 0.8));
	// Organic, wandering side edges; the back sheet is widest and densest.
	float edgeNoise = vLow.y;
	float edge = 1.0 - smoothstep(0.5 - L * 0.08, 1.0, abs(u) + (edgeNoise - 0.5) * 0.55);
	// Ragged top: the water spills over the lip in tongues, not along a straight edge.
	float lip = smoothstep(0.0, 0.04 + 0.14 * vLow.z, s);
	float v = streak * 0.75 + clump * 0.45;
	// The front sheet stands in for the old mid sheet too: a little denser than it was.
	float lo = L < 0.5 ? 0.4 : 0.55;
	float density = smoothstep(lo, lo + 0.3, v) * edge * lip;
	// Thicker, whiter churn where the sheets hit the water.
	density = max(density, smoothstep(0.86, 1.0, s) * edge * (0.45 + 0.4 * clump));
	if (density < ign(gl_FragCoord.xy)) discard;

	vec3 back = mix(vec3(0.13, 0.23, 0.33), vec3(0.44, 0.58, 0.72), streak);
	vec3 mid = mix(vec3(0.5, 0.65, 0.8), vec3(0.81, 0.9, 1.0), streak);
	vec3 front = mix(vec3(0.81, 0.9, 1.0), vec3(1.0), streak);
	vec3 col = L < 0.5 ? back : mix(mid, front, 0.55);
	// Bright flecks on dense streaks, the lit lip and the foamy foot.
	col = mix(col, vec3(1.0), smoothstep(0.72, 0.9, streak) * 0.6);
	col = mix(col, vec3(0.93, 0.97, 1.0), (1.0 - smoothstep(0.0, 0.12, s)) * 0.5 + smoothstep(0.85, 1.0, s) * 0.45);
	CLASS_OUT(mix(col, uFogColor, fogAmount(vDepth) * 0.55), ${CLASS.water});
}
`;

const PARTICLE_VERTEX = /* glsl */ `
${FALL_PATH}
attribute vec4 aSeed;
uniform float uViewH;
varying float vBright;
varying float vDepth;
void main() {
	float rate = mix(0.42, 0.62, aSeed.z);
	float t = fract(uTime * rate + aSeed.x);
	bool sprayOnly = aSeed.w > 0.62;
	float fallEnd = sprayOnly ? 0.0 : 0.64;
	float u = aSeed.y * 2.0 - 1.0;
	u = sign(u) * pow(abs(u), 1.25) * 0.82;
	vec3 p;
	float size;
	float bright;
	if (t < fallEnd) {
		// Falling along the sheets, a little in front of them (s linear in time: free fall).
		// Staggered start below the lip so the drops don't line up along it.
		float s = mix(fract(aSeed.z * 17.3) * 0.18, 1.0, t / fallEnd);
		float ahead = 0.05 + fract(aSeed.w * 13.7) * 0.4;
		p = fallPoint(u, s, ahead);
		p.x += (fract(aSeed.z * 31.0) - 0.5) * 0.16 * s;
		size = mix(0.026, 0.05, fract(aSeed.x * 7.3));
		bright = 0.7 + 0.3 * fract(aSeed.y * 19.1);
	} else {
		// Spray: ballistic burst from the foot, mostly forward and sideways.
		float a = (t - fallEnd) / (1.0 - fallEnd);
		float T = a * (sprayOnly ? 1.5 : 0.85);
		vec3 o = fallPoint(u * 0.85, 1.0, 0.1);
		float ang = -0.35 + fract(aSeed.z * 7.7) * 3.84;
		float hs = mix(0.3, 1.6, fract(aSeed.y * 5.3));
		float vs = mix(0.9, sprayOnly ? 3.4 : 2.2, fract(aSeed.x * 3.9));
		p = o + vec3(cos(ang) * hs * 1.2, 0.0, sin(ang) * hs) * T;
		p.y += vs * T - 2.4 * T * T;
		size = mix(0.022, 0.042, fract(aSeed.w * 9.1)) * (1.0 - a * 0.55);
		bright = 1.0 - a * 0.35;
		if (p.y < WATER_LEVEL) size = 0.0;
	}
	vBright = bright;
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
	float px = size * uViewH * projectionMatrix[1][1] * 0.5 / max(vDepth, 0.1);
	gl_PointSize = size > 0.0 ? clamp(px, 1.0, 8.0) : 0.0;
}
`;

const PARTICLE_FRAGMENT = /* glsl */ `
varying float vBright;
varying float vDepth;
void main() {
	vec2 c = gl_PointCoord - 0.5;
	if (dot(c, c) > 0.25) discard;
	vec3 col = mix(vec3(0.62, 0.76, 0.9), vec3(1.0), vBright);
	CLASS_OUT(mix(col, uFogColor, fogAmount(vDepth) * 0.5), ${CLASS.water});
}
`;

function hash(i: number, k: number) {
	const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
	return s - Math.floor(s);
}

/** Two curtain grids in (u, s, layer) parameter space; the vertex shader places them. */
function curtainGeometry(lowTier: boolean) {
	const cols = lowTier ? 16 : 24;
	const rows = lowTier ? 26 : 34;
	const position: number[] = [];
	const index: number[] = [];
	for (const layer of [0, 2]) {
		const base = position.length / 3;
		for (let j = 0; j <= rows; j++) {
			for (let i = 0; i <= cols; i++) position.push((i / cols) * 2 - 1, j / rows, layer);
		}
		for (let j = 0; j < rows; j++) {
			for (let i = 0; i < cols; i++) {
				const a = base + j * (cols + 1) + i;
				const b = a + cols + 1;
				index.push(a, b, a + 1, a + 1, b, b + 1);
			}
		}
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
	geometry.setIndex(index);
	geometry.boundingSphere = FALL_BOUNDS.clone();
	return geometry;
}

/** World-space bounds of the fall, its spray and its reflection source (for frustum culling). */
const FALL_BOUNDS = new Sphere(
	new Vector3(FALL.x, FALL.lipY * 0.5, (FALL.lipZ + FALL.footZ) * 0.5 + 0.8),
	Math.hypot(FALL.halfWidth * 1.8 + 2, FALL.lipY * 0.5 + 1.5, 3.5)
);

export function createWaterfall(uniforms: ValleyUniforms, lowTier: boolean) {
	const curtains = new Mesh(
		curtainGeometry(lowTier),
		valleyMaterial(uniforms, {
			vertexShader: CURTAIN_VERTEX,
			fragmentShader: CURTAIN_FRAGMENT
		})
	);
	curtains.renderOrder = 1;
	curtains.layers.enable(REFLECT_LAYER);

	const count = lowTier ? 1500 : 5000;
	const seeds = new Float32Array(count * 4);
	for (let i = 0; i < count * 4; i++) seeds[i] = hash(i >> 2, (i & 3) + 1);
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(count * 3), 3));
	geometry.setAttribute('aSeed', new Float32BufferAttribute(seeds, 4));
	geometry.boundingSphere = FALL_BOUNDS.clone();
	const viewH = { value: 720 };
	const particles = new Points(
		geometry,
		valleyMaterial(uniforms, {
			vertexShader: PARTICLE_VERTEX,
			fragmentShader: PARTICLE_FRAGMENT,
			uniforms: { uViewH: viewH }
		})
	);
	particles.renderOrder = 1;
	particles.layers.enable(REFLECT_LAYER);
	// Point sizes are in pixels of whatever target is bound (sceneRT or the reflection RT).
	const size = new Vector2();
	particles.onBeforeRender = (renderer: WebGLRenderer) => {
		const target = renderer.getRenderTarget();
		viewH.value = target ? target.height : renderer.getDrawingBufferSize(size).y;
	};
	return { meshes: [curtains, particles] };
}
