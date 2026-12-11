import {
	BufferGeometry,
	DataTexture,
	DataUtils,
	Float32BufferAttribute,
	HalfFloatType,
	InstancedBufferAttribute,
	InstancedMesh,
	LinearFilter,
	Matrix4,
	Points,
	Quaternion,
	RGBAFormat,
	ShaderMaterial,
	Sphere,
	Vector3
} from 'three';
import { CLASS, CLASS_PRELUDE } from '../ascii/ascii-shaders';
import { displayColor } from '../color';
import { FLOWER_FRAGMENT, FLOWER_VERTEX } from '../flower-shaders';
import { VALLEY_FOG } from '../timing';
import { valleyMaterial, type ValleyPart, type ValleyUniforms } from './materials';
import type { NavGrid } from './nav-grid';
import { discoveryLegs, pointAlong, type Leg } from './path-graph';
import { heightAt, sampleField } from './terrain';
import { STOPS } from './village';
import { hash2 } from './world-map';

/**
 * Surface link (Phase 3A): a few of the Surface's own flowers grow down here, along the shores
 * and inside the lantern rings (the Surface shaders reused as they are, drawn dimmer and as
 * class plant with a hard alpha cut, since the class rides in the scene's alpha), and sparse
 * wisps drift over the valley, denser near the lanterns (Points, class sparkle). Both freeze
 * with `uTime` under reduced motion.
 *
 * Phase 3B: a few guiding wisps in the same Points draw flow along the shortest routes between
 * consecutive stops (the discovery flow, `path-graph.ts`), drifting a little off the path axis
 * at 0.6–1.6 units up, gathering and fading at the next stop, then reborn at the previous one.
 * Passive: no state is kept.
 */

const FLOWERS = { high: 320, low: 170 } as const;
const WISPS = { high: 150, low: 60 } as const;
const GUIDES = { high: 30, low: 12 } as const;
/** Samples per route row in the route texture. */
const SAMPLES = 128;
/** Guide speed along a route (u/s, before the gathering ease). */
const GUIDE_SPEED = 0.85;

const PASTELS = [
	[0.8, 0.72, 0.98],
	[0.98, 0.74, 0.86],
	[0.62, 0.92, 0.94]
] as const;

/** The Surface fragment, ending in the valley's class output instead of alpha blending. */
const FRAGMENT =
	CLASS_PRELUDE +
	FLOWER_FRAGMENT.replace(
		'gl_FragColor = vec4(col, alpha);',
		`if (alpha < 0.5) discard;\n\tCLASS_OUT(col * 0.55, ${CLASS.plant});`
	);

const WISP_VERTEX = /* glsl */ `
uniform sampler2D uRoutes;
uniform float uRouteRows;
attribute float aPhase;
/** Guides: x = route row (-1 = a free wisp), y = start offset, z = cycles per second, w = lane. */
attribute vec4 aGuide;
varying float vGlow;
varying float vDepth;
const float SAMPLES = ${SAMPLES.toFixed(1)};
void main() {
	vec3 p = position;
	float fade = 1.0;
	if (aGuide.x >= 0.0) {
		float cycle = fract(aGuide.y + uTime * aGuide.z);
		// Ease-out along the route: they slow and gather toward the stop, then fade.
		float s = 1.0 - (1.0 - cycle) * (1.0 - cycle);
		float row = (aGuide.x + 0.5) / uRouteRows;
		float u = (s * (SAMPLES - 2.0) + 0.5) / SAMPLES;
		vec3 c = texture2D(uRoutes, vec2(u, row)).xyz;
		vec2 ahead = texture2D(uRoutes, vec2(u + 1.0 / SAMPLES, row)).xz - c.xz;
		vec2 dir = ahead / max(length(ahead), 1e-4);
		float off = aGuide.w + 0.3 * sin(uTime * 0.8 + aPhase * 31.0);
		float lift = 0.6 + aPhase + 0.12 * sin(uTime * 1.3 + aPhase * 11.0);
		p = c + vec3(-dir.y * off, lift, dir.x * off);
		fade = smoothstep(0.0, 0.08, cycle) * (1.0 - smoothstep(0.8, 1.0, cycle));
	} else {
		float t = uTime * 0.35 + aPhase * 40.0;
		p += vec3(sin(t) * 0.35, sin(t * 1.3 + 1.7) * 0.18, cos(t * 0.8) * 0.35);
	}
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	vGlow = (0.55 + 0.45 * sin(uTime * 1.7 + aPhase * 17.0)) * fade;
	gl_PointSize = fade > 0.02 ? clamp(34.0 / vDepth, 1.5, 4.0) : 0.0;
	gl_Position = projectionMatrix * view;
}
`;

const WISP_FRAGMENT = /* glsl */ `
varying float vGlow;
varying float vDepth;
void main() {
	if (length(gl_PointCoord - 0.5) > 0.5) discard;
	vec3 col = vec3(0.62, 0.8, 0.95) * (0.35 + 0.65 * vGlow);
	CLASS_OUT(mix(col, uFogColor, fogAmount(vDepth) * 0.7), ${CLASS.sparkle});
}
`;

/** Deterministic sampler (same valley on every visit). */
function sequence(seed: number) {
	let i = 0;
	return () => hash2(seed + i++ * 1.618, seed * 0.37 - i * 2.414);
}

const flat = (grid: NavGrid, x: number, z: number) =>
	sampleField(grid, grid.walk, x, z) < -0.3 &&
	x > grid.x0 &&
	z > grid.z0 &&
	x < grid.x0 + grid.cols * grid.step &&
	z < grid.z0 + grid.rows * grid.step;

/** Stops with a lantern ring (flowers and wisps gather in the light). */
const LIT_STOPS = STOPS.filter((stop) => stop.lantern);

function flowerSpots(grid: NavGrid, count: number) {
	const rand = sequence(11);
	const spots: [number, number][] = [];
	const w = grid.x0 + (grid.cols - 1) * grid.step;
	const d = grid.z0 + (grid.rows - 1) * grid.step;
	// A third inside the lantern rings, the rest along the shores (just out of the water).
	for (let guard = 0; spots.length < count && guard < count * 300; guard++) {
		let x: number;
		let z: number;
		if (spots.length < count / 3) {
			const stop = LIT_STOPS[Math.floor(rand() * LIT_STOPS.length) % LIT_STOPS.length];
			const a = rand() * Math.PI * 2;
			const r = stop.safeZone.radius * (0.35 + 0.6 * Math.sqrt(rand()));
			x = stop.safeZone.center[0] + Math.cos(a) * r;
			z = stop.safeZone.center[1] + Math.sin(a) * r;
		} else {
			x = grid.x0 + rand() * (w - grid.x0);
			z = grid.z0 + rand() * (d - grid.z0);
			const water = sampleField(grid, grid.water, x, z);
			if (water < 0.15 || water > 0.9) continue;
		}
		if (flat(grid, x, z)) spots.push([x, z]);
	}
	return spots;
}

function createFlowers(uniforms: ValleyUniforms, grid: NavGrid, count: number) {
	const spots = flowerSpots(grid, count);
	const rand = sequence(29);
	const n = spots.length;
	const quad = new BufferGeometry();
	quad.setAttribute(
		'position',
		new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)
	);
	quad.setIndex([0, 1, 2, 0, 2, 3]);
	const colors = new Float32Array(n * 3);
	const phase = new Float32Array(n);
	const kind = new Float32Array(n);
	const spin = new Float32Array(n);
	const tilt = new Float32Array(n);
	const material = new ShaderMaterial({
		uniforms: {
			uTime: uniforms.uTime,
			uWind: uniforms.uWind,
			uDive: { value: 0 },
			uHaze: { value: displayColor(VALLEY_FOG) },
			uFog: { value: displayColor(VALLEY_FOG) },
			uSink: { value: 0 }
		},
		vertexShader: FLOWER_VERTEX,
		fragmentShader: FRAGMENT
	});
	const mesh = new InstancedMesh(quad, material, Math.max(1, n));
	mesh.count = n;
	const m = new Matrix4();
	const pos = new Vector3();
	const scale = new Vector3();
	const rot = new Quaternion();
	spots.forEach(([x, z], i) => {
		const leaf = rand() < 0.08;
		const c = leaf
			? [0.05, 0.14, 0.09]
			: rand() < 0.75
				? [0.92, 0.93, 0.95]
				: PASTELS[Math.floor(rand() * 3) % 3];
		colors.set(c, i * 3);
		phase[i] = rand();
		kind[i] = leaf ? 1 : 0;
		spin[i] = rand() * Math.PI * 2;
		tilt[i] = leaf ? 0.9 : 0.55 + rand() * 0.45;
		const s = (leaf ? 0.085 : 0.1) * (0.75 + rand() * 0.6);
		mesh.setMatrixAt(
			i,
			m.compose(pos.set(x, heightAt(x, z) + s * 0.5, z), rot, scale.setScalar(s))
		);
	});
	quad.setAttribute('aColor', new InstancedBufferAttribute(colors, 3));
	quad.setAttribute('aPhase', new InstancedBufferAttribute(phase, 1));
	quad.setAttribute('aKind', new InstancedBufferAttribute(kind, 1));
	quad.setAttribute('aSpin', new InstancedBufferAttribute(spin, 1));
	quad.setAttribute('aTilt', new InstancedBufferAttribute(tilt, 1));
	mesh.frustumCulled = false;
	return mesh;
}

/** Route texture: one row per leg, SAMPLES evenly spaced points (x, ground y, z). */
function routeTexture(legs: Leg[]) {
	const rows = Math.max(1, legs.length);
	const data = new Uint16Array(SAMPLES * rows * 4);
	legs.forEach((leg, row) => {
		for (let i = 0; i < SAMPLES; i++) {
			const [x, z] = pointAlong(leg.points, (i / (SAMPLES - 1)) * leg.length);
			const k = (row * SAMPLES + i) * 4;
			data[k] = DataUtils.toHalfFloat(x);
			data[k + 1] = DataUtils.toHalfFloat(heightAt(x, z));
			data[k + 2] = DataUtils.toHalfFloat(z);
			data[k + 3] = DataUtils.toHalfFloat(1);
		}
	});
	const texture = new DataTexture(data, SAMPLES, rows, RGBAFormat, HalfFloatType);
	texture.minFilter = LinearFilter;
	texture.magFilter = LinearFilter;
	texture.needsUpdate = true;
	return { texture, rows };
}

function createWisps(uniforms: ValleyUniforms, grid: NavGrid, count: number, guides: number) {
	const rand = sequence(47);
	const position: number[] = [];
	const phase: number[] = [];
	const guide: number[] = [];
	const w = grid.x0 + (grid.cols - 1) * grid.step;
	const d = grid.z0 + (grid.rows - 1) * grid.step;
	for (let guard = 0; phase.length < count && guard < count * 200; guard++) {
		let x: number;
		let z: number;
		if (phase.length < count * 0.4) {
			const stop = LIT_STOPS[Math.floor(rand() * LIT_STOPS.length) % LIT_STOPS.length];
			const a = rand() * Math.PI * 2;
			const r = stop.safeZone.radius * 1.2 * Math.sqrt(rand());
			x = stop.safeZone.center[0] + Math.cos(a) * r;
			z = stop.safeZone.center[1] + Math.sin(a) * r;
		} else {
			x = grid.x0 + rand() * (w - grid.x0);
			z = grid.z0 + rand() * (d - grid.z0);
			if (sampleField(grid, grid.walk, x, z) > 0.5) continue;
		}
		position.push(x, heightAt(x, z) + 0.35 + rand() * 1.4, z);
		phase.push(rand());
		guide.push(-1, 0, 0, 0);
	}
	// Guides: spread over the legs by length (at least one each), evenly staggered in time.
	const legs = discoveryLegs(STOPS).filter((leg) => leg.length > 1);
	const total = legs.reduce((n, leg) => n + leg.length, 0);
	legs.forEach((leg, row) => {
		const n = Math.max(1, Math.round((guides * leg.length) / total));
		for (let i = 0; i < n; i++) {
			position.push(0, 0, 0);
			phase.push(rand());
			guide.push(row, (i + rand() * 0.6) / n, GUIDE_SPEED / leg.length, (rand() - 0.5) * 0.7);
		}
	});
	const routes = routeTexture(legs);
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
	geometry.setAttribute('aPhase', new Float32BufferAttribute(phase, 1));
	geometry.setAttribute('aGuide', new Float32BufferAttribute(guide, 4));
	geometry.boundingSphere = new Sphere(new Vector3(), 1e5);
	const points = new Points(
		geometry,
		valleyMaterial(uniforms, {
			vertexShader: WISP_VERTEX,
			fragmentShader: WISP_FRAGMENT,
			uniforms: { uRoutes: { value: routes.texture }, uRouteRows: { value: routes.rows } }
		})
	);
	points.frustumCulled = false;
	return { points, routes: routes.texture };
}

export function createSurfaceLink(
	uniforms: ValleyUniforms,
	lowTier: boolean,
	grid: NavGrid
): ValleyPart {
	const tier = lowTier ? 'low' : 'high';
	const wisps = createWisps(uniforms, grid, WISPS[tier], GUIDES[tier]);
	return {
		meshes: [createFlowers(uniforms, grid, FLOWERS[tier]), wisps.points],
		dispose() {
			wisps.routes.dispose();
		}
	};
}
