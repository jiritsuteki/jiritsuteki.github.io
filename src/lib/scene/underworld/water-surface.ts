import {
	BufferGeometry,
	DataTexture,
	Float32BufferAttribute,
	LinearFilter,
	Mesh,
	RedFormat,
	UnsignedByteType,
	Vector4,
	type Object3D
} from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { FALL, PLUNGE, WATER_Y } from './layout';
import { LANTERN_SLOTS, valleyMaterial, type ValleyPart, type ValleyUniforms } from './materials';
import type { NavGrid } from './nav-grid';
import { createPlanarReflection } from './reflection';
import { RIPPLE_SLOTS, type RippleUniforms } from './ripples';
import { WATER_NOISE } from './waterfall';

/**
 * Water surface: flat quads at WATER_Y over the pool and the creek (only the 8-unit tiles that
 * hold water, one merged draw, drawn after the terrain so land rejects it by depth). The
 * shoreline comes from the nav grid's water distance in an R8 texture (the same samples the
 * terrain mesh is built from, so foam lines sit on the real shore).
 * Dark navy mirror: rippled normal, Fresnel-weighted planar reflection (desktop) or a fake moon
 * sheen + fall column (low tier), lantern glints, shore foam, expanding rings at the plunge and
 * the horse's hoof rings (`uRipples`, Phase 3A).
 */

const f = (n: number) => n.toFixed(4);
/** SDF texture range: stored as (sdf + RANGE) / (2 RANGE), clamped. */
const RANGE = 2;

const SURFACE_VERTEX = /* glsl */ `
varying vec3 vWorld;
varying float vDepth;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const SURFACE_FRAGMENT = /* glsl */ `
${WATER_NOISE}
uniform sampler2D uSdf;
uniform vec4 uSdfBox;
uniform vec4 uRipples[${RIPPLE_SLOTS}];
uniform float uClock;
#ifdef REFLECT
uniform sampler2D uReflect;
uniform mat4 uReflectMatrix;
#endif
varying vec3 vWorld;
varying float vDepth;
const vec2 PLUNGE_C = vec2(${f(PLUNGE.x)}, ${f(PLUNGE.z)});
const vec2 PLUNGE_R = vec2(${f(PLUNGE.rx)}, ${f(PLUNGE.rz)});
const float FALL_X = ${f(FALL.x)};
const float FALL_HW = ${f(FALL.halfWidth)};
const float FALL_FOOT_Z = ${f(FALL.footZ)};

float ripple(vec2 p, float t) {
	float h = n21(p * 1.6 + vec2(t * 0.13, t * 0.05)) * 0.6 + n21(p * 4.2 + vec2(-t * 0.09, t * 0.17)) * 0.4;
	// Waves running out from the plunge.
	float r = length(p - PLUNGE_C);
	return h + 0.22 * sin(r * 7.0 - t * 2.6) * exp(-r * 0.55);
}

/** Interleaved gradient noise (per-pixel dither threshold). */
float ign(vec2 p) {
	return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
	vec2 xz = vWorld.xz;
	float sdf = texture2D(uSdf, (xz - uSdfBox.xy) * uSdfBox.zw).r * ${f(2 * RANGE)} - ${f(RANGE)};
	// Soft shore: coverage thins out over the last 0.4 units (dithered, so the dark wet bed
	// underneath shows through) instead of a cut-out edge. The water stays opaque class 5.
	float edgeNoise = n21(xz * 3.1) - 0.5;
	if (smoothstep(0.08, -0.4, sdf + edgeNoise * 0.12) < ign(gl_FragCoord.xy)) discard;
	float t = uTime;
	const float e = 0.06;
	float h0 = ripple(xz, t);
	vec2 g = vec2(ripple(xz + vec2(e, 0.0), t) - h0, ripple(xz + vec2(0.0, e), t) - h0) / e;
	vec3 n = normalize(vec3(-g.x * 0.08, 1.0, -g.y * 0.08));
	vec3 v = normalize(cameraPosition - vWorld);
	float ndv = max(dot(n, v), 0.0);
	float fres = 0.42 + 0.58 * pow(1.0 - ndv, 2.0);
	// Reflections are strongest near the fall and fade out across the clearing.
	vec2 fromFall = (xz - vec2(FALL_X, FALL_FOOT_Z)) / vec2(4.5, 3.2);
	float near = exp(-dot(fromFall, fromFall));
	float nearFall = 0.3 + 0.7 * near;

	// Near-black navy, barely lighter on the wave crests.
	vec3 col = mix(vec3(0.005, 0.01, 0.019), vec3(0.014, 0.025, 0.042), smoothstep(0.35, 0.8, h0));
#ifdef REFLECT
	// Broken, ripple-distorted reflection: four jittered taps, cut into horizontal bands, strong
	// (×0.7) below the fall and fading across the clearing.
	vec4 rp = uReflectMatrix * vec4(vWorld, 1.0);
	vec2 ruv = rp.xy / rp.w + g * 0.011;
	float a = h0 * 6.28;
	vec2 o1 = vec2(cos(a), sin(a)) * 0.006;
	vec2 o2 = vec2(-o1.y, o1.x) * 1.6;
	vec3 refl = (texture2D(uReflect, ruv + o1).rgb + texture2D(uReflect, ruv - o1).rgb
		+ texture2D(uReflect, ruv + o2).rgb + texture2D(uReflect, ruv - o2).rgb) * 0.25;
	float bands = 0.45 + 0.75 * smoothstep(0.2, 0.8, n21(vec2(xz.x * 2.6 + g.x * 0.8, xz.y * 6.0 + g.y * 0.5 - t * 0.4)));
	col += refl * fres * mix(0.14, 0.7, near) * bands * vec3(0.85, 0.92, 1.0);
#else
	// Low tier: fake moon sheen on the crests + a broken column of the fall's light.
	float sheen = smoothstep(0.62, 0.92, n21(xz * vec2(2.2, 5.0) + g * 0.4 + vec2(0.0, t * 0.1)));
	col += vec3(0.32, 0.42, 0.56) * sheen * fres * nearFall * 0.16;
	float column = exp(-pow((xz.x - FALL_X) / (FALL_HW * 1.1), 2.0))
		* smoothstep(FALL_FOOT_Z - 0.2, FALL_FOOT_Z + 0.4, xz.y) * (1.0 - smoothstep(FALL_FOOT_Z + 0.6, FALL_FOOT_Z + 3.2, xz.y));
	float streaks = smoothstep(0.3, 0.8, n21(vec2(xz.x * 5.0 + g.x * 0.6, xz.y * 0.9 - t * 0.25)));
	col += vec3(0.55, 0.68, 0.82) * column * streaks * fres * 0.7;
#endif
	// Warm glints from the lanterns on the ripples.
	col += lantern(vWorld + vec3(0.0, -0.4, 0.0), n) * 0.06 * (0.3 + 0.7 * smoothstep(0.4, 0.85, h0));
	// Warm streaks under the lanterns: elongated toward the viewer, broken by the ripples.
	for (int i = 0; i < ${LANTERN_SLOTS}; i++) {
		vec2 d = xz - uLanternPos[i].xz;
		float across = exp(-d.x * d.x / 0.05) * smoothstep(-0.3, 0.2, d.y) * (1.0 - smoothstep(0.4, 2.2, d.y));
		float brk = smoothstep(0.35, 0.75, n21(vec2(xz.x * 3.0 + g.x * 0.5, xz.y * 8.0 - t * 0.5)));
		col += uLanternCol[i] * across * brk * 0.22;
	}
	// Low drifting mist veil over the water: soft blue-grey patches, denser toward the fall.
	float veil = n21(xz * 0.55 + vec2(t * 0.05, t * 0.02)) * 0.6 + n21(xz * 1.3 + vec2(-t * 0.07, t * 0.04)) * 0.4;
	col += vec3(0.5, 0.58, 0.68) * smoothstep(0.38, 0.8, veil) * mix(0.32, 1.0, near) * 0.17;

	// Foam: a thin, noise-gated broken line near the shore; churn and rings at the plunge.
	float gate = smoothstep(0.55, 0.75, n21(xz * 2.6 + vec2(t * 0.04, 0.0)))
		* smoothstep(0.35, 0.7, n21(xz * 9.0 + vec2(t * 0.15, -t * 0.1)));
	float line = 1.0 - smoothstep(0.0, 0.03, abs(sdf + 0.16 + 0.04 * sin(t * 0.8 + xz.x * 3.0)));
	float shore = line * gate;
	vec2 q = (xz - PLUNGE_C) / PLUNGE_R;
	float r = length(q);
	float churn = (1.0 - smoothstep(0.25, 1.15, r)) * smoothstep(0.25, 0.65, n21(xz * 4.5 + vec2(0.0, t * 1.4)));
	float phase = r * 1.6 - t * 0.45;
	float ring = pow(abs(cos(3.14159 * phase)), 16.0) * (1.0 - smoothstep(0.7, 2.6, r)) * smoothstep(0.55, 0.8, r);
	ring *= smoothstep(0.3, 0.6, n21(vec2(atan(q.y, q.x) * 3.0, r * 2.0 - t * 0.3)));
	// Hoof rings: expanding thin foam bands, fading over 1.6 s.
	float hoof = 0.0;
	for (int i = 0; i < ${RIPPLE_SLOTS}; i++) {
		float age = uClock - uRipples[i].z;
		if (age < 0.0 || age > 1.6) continue;
		float rr = length(xz - uRipples[i].xy);
		float front = 0.12 + age * 1.15;
		hoof += (1.0 - smoothstep(0.0, 0.05 + age * 0.04, abs(rr - front))) * uRipples[i].w * (1.0 - age / 1.6);
	}
	float foam = clamp(max(max(shore * 0.45, hoof * 0.75), max(churn, ring * 0.5)), 0.0, 1.0);
	col = mix(col, vec3(0.78, 0.88, 0.98), foam);

	// Distance fog only (the valley's low height fog would lift the mirror toward grey).
	col = mix(col, uFogColor, focusFog(vWorld, 1.0));
	CLASS_OUT(mix(col, uFogColor, fogAmount(vDepth)), ${CLASS.water});
}
`;

function rootOf(object: Object3D) {
	let node = object;
	while (node.parent) node = node.parent;
	return node;
}

/** The grid's water distance as an R8 texture (stored as (sdf + RANGE) / (2 RANGE)). */
function sdfTexture(grid: NavGrid) {
	const data = new Uint8Array(grid.cols * grid.rows);
	for (let k = 0; k < data.length; k++) {
		const v = Math.min(1, Math.max(0, (grid.water[k] + RANGE) / (2 * RANGE)));
		data[k] = Math.round(v * 255);
	}
	const texture = new DataTexture(data, grid.cols, grid.rows, RedFormat, UnsignedByteType);
	texture.minFilter = LinearFilter;
	texture.magFilter = LinearFilter;
	texture.unpackAlignment = 1;
	texture.needsUpdate = true;
	// Texel centres sit on the grid samples.
	const h = grid.step / 2;
	const box = new Vector4(
		grid.x0 - h,
		grid.z0 - h,
		1 / (grid.cols * grid.step),
		1 / (grid.rows * grid.step)
	);
	return { texture, box };
}

/** Quads (TILE × TILE) over every tile of the grid that holds water. */
function waterTiles(grid: NavGrid) {
	const TILE = 8;
	const position: number[] = [];
	const per = Math.round(TILE / grid.step);
	for (let tj = 0; tj < grid.rows - 1; tj += per) {
		for (let ti = 0; ti < grid.cols - 1; ti += per) {
			let wet = false;
			for (let j = tj; j <= Math.min(grid.rows - 1, tj + per) && !wet; j++) {
				for (let i = ti; i <= Math.min(grid.cols - 1, ti + per); i++) {
					if (grid.water[j * grid.cols + i] < 0.3) {
						wet = true;
						break;
					}
				}
			}
			if (!wet) continue;
			const x0 = grid.x0 + ti * grid.step;
			const z0 = grid.z0 + tj * grid.step;
			const x1 = grid.x0 + Math.min(grid.cols - 1, ti + per) * grid.step;
			const z1 = grid.z0 + Math.min(grid.rows - 1, tj + per) * grid.step;
			// Two triangles facing up (counter-clockwise seen from above).
			position.push(x0, WATER_Y, z0, x0, WATER_Y, z1, x1, WATER_Y, z1);
			position.push(x0, WATER_Y, z0, x1, WATER_Y, z1, x1, WATER_Y, z0);
		}
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
	geometry.computeBoundingSphere();
	return geometry;
}

export function createWaterSurface(
	uniforms: ValleyUniforms,
	lowTier: boolean,
	grid: NavGrid,
	ripples: RippleUniforms
): ValleyPart {
	const sdf = sdfTexture(grid);
	const box = sdf.box;
	const reflection = lowTier ? null : createPlanarReflection(WATER_Y);
	const surface = new Mesh(
		waterTiles(grid),
		valleyMaterial(uniforms, {
			vertexShader: SURFACE_VERTEX,
			fragmentShader: SURFACE_FRAGMENT,
			defines: reflection ? { REFLECT: 1 } : {},
			uniforms: {
				uSdf: { value: sdf.texture },
				uSdfBox: { value: box },
				...ripples,
				...(reflection
					? {
							uReflect: { value: reflection.target.texture },
							uReflectMatrix: { value: reflection.matrix }
						}
					: {})
			}
		})
	);
	surface.renderOrder = 1;
	return {
		meshes: [surface],
		beforeRender: reflection
			? (renderer, camera) => reflection.update(renderer, rootOf(surface), camera)
			: undefined,
		dispose() {
			sdf.texture.dispose();
			reflection?.dispose();
		}
	};
}
