import {
	BufferGeometry,
	Float32BufferAttribute,
	InstancedBufferAttribute,
	InstancedMesh,
	Matrix4,
	Points,
	Quaternion,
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
import { heightAt, sampleField } from './terrain';
import { hash2, STOPS } from './world-map';

/**
 * Surface link (Phase 3A): a few of the Surface's own flowers grow down here, along the shores
 * and inside the lantern rings (the Surface shaders reused as they are, drawn dimmer and as
 * class plant with a hard alpha cut, since the class rides in the scene's alpha), and sparse
 * wisps drift over the valley, denser near the lanterns (Points, class sparkle). Both freeze
 * with `uTime` under reduced motion.
 */

const FLOWERS = { high: 320, low: 170 } as const;
const WISPS = { high: 150, low: 60 } as const;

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
attribute float aPhase;
varying float vGlow;
varying float vDepth;
void main() {
	vec3 p = position;
	float t = uTime * 0.35 + aPhase * 40.0;
	p += vec3(sin(t) * 0.35, sin(t * 1.3 + 1.7) * 0.18, cos(t * 0.8) * 0.35);
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	vGlow = 0.55 + 0.45 * sin(uTime * 1.7 + aPhase * 17.0);
	gl_PointSize = clamp(34.0 / vDepth, 1.5, 4.0);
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
			const stop = STOPS[Math.floor(rand() * STOPS.length) % STOPS.length];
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

function createWisps(uniforms: ValleyUniforms, grid: NavGrid, count: number) {
	const rand = sequence(47);
	const position: number[] = [];
	const phase: number[] = [];
	const w = grid.x0 + (grid.cols - 1) * grid.step;
	const d = grid.z0 + (grid.rows - 1) * grid.step;
	for (let guard = 0; phase.length < count && guard < count * 200; guard++) {
		let x: number;
		let z: number;
		if (phase.length < count * 0.4) {
			const stop = STOPS[Math.floor(rand() * STOPS.length) % STOPS.length];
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
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
	geometry.setAttribute('aPhase', new Float32BufferAttribute(phase, 1));
	geometry.boundingSphere = new Sphere(new Vector3(), 1e5);
	const points = new Points(
		geometry,
		valleyMaterial(uniforms, { vertexShader: WISP_VERTEX, fragmentShader: WISP_FRAGMENT })
	);
	points.frustumCulled = false;
	return points;
}

export function createSurfaceLink(
	uniforms: ValleyUniforms,
	lowTier: boolean,
	grid: NavGrid
): ValleyPart {
	const tier = lowTier ? 'low' : 'high';
	return {
		meshes: [createFlowers(uniforms, grid, FLOWERS[tier]), createWisps(uniforms, grid, WISPS[tier])]
	};
}
