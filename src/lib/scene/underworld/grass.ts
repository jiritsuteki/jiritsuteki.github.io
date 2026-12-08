import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, Points } from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { displayColor } from '../color';
import { valleyMaterial, type ValleyUniforms } from './materials';
import { heightAt, VALLEY } from './terrain';

/**
 * Foreground grass: one merged geometry of two-segment blades in the bottom band (plant class),
 * very dark emerald roots and bright emerald tips, wind in the vertex shader (the flower
 * technique). Plus a few tiny blue/white sparkle points (sparkle class). Merged, not
 * instanced: one draw each.
 */

const GRASS_VERTEX = /* glsl */ `
attribute vec3 aColor;
attribute vec3 aRoot;
attribute float aBend;
varying vec3 vColor;
varying vec3 vWorld;
varying float vDepth;
void main() {
	vec3 p = position;
	float gust = 0.55 + 0.45 * sin(aRoot.x * 0.3 - uTime * 0.8);
	float sway = sin(uTime * 1.6 + aRoot.x * 0.8 + aRoot.z * 0.55);
	vec2 push = vec2(sway, 0.35 * cos(uTime * 1.2 + aRoot.z)) * gust * aBend * aBend * 0.14 * uWind;
	p.xz += push;
	vColor = aColor;
	vWorld = p;
	vec4 view = viewMatrix * vec4(p, 1.0);
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const GRASS_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying float vDepth;
void main() {
	vec3 col = vColor * moonLight(vec3(0.0, 1.0, 0.0)) + lantern(vWorld, vec3(0.0, 1.0, 0.0)) * (vColor + 0.03);
	CLASS_OUT(applyFog(col, vWorld, vDepth), ${CLASS.plant});
}
`;

const SPARK_VERTEX = /* glsl */ `
attribute float aSeed;
varying float vGlow;
void main() {
	vGlow = 0.55 + 0.45 * sin(uTime * (1.2 + aSeed * 2.0) + aSeed * 40.0);
	gl_PointSize = 2.0;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SPARK_FRAGMENT = /* glsl */ `
varying float vGlow;
void main() {
	vec3 col = mix(vec3(0.6, 0.78, 1.0), vec3(1.0), vGlow * 0.6);
	CLASS_OUT(col * (0.5 + 0.5 * vGlow), ${CLASS.sparkle});
}
`;

function hash(i: number, k: number) {
	const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
	return s - Math.floor(s);
}

export function createGrass(uniforms: ValleyUniforms, lowTier: boolean) {
	const { grass: band, pool } = VALLEY;
	const blades = lowTier ? 1500 : 5000;
	// Two segments per blade: 3 triangles, 9 vertices.
	const position = new Float32Array(blades * 27);
	const root = new Float32Array(blades * 27);
	const bend = new Float32Array(blades * 9);
	const colour = new Float32Array(blades * 27);
	const base = displayColor('#04110b');
	const mid = displayColor('#123a26');
	const tipA = displayColor('#2a7a50');
	const tipB = displayColor('#45a36c');
	let n = 0;
	for (let i = 0; n < blades && i < blades * 4; i++) {
		const x = (hash(i, 1) * 2 - 1) * band.halfWidth;
		const z = band.zMin + hash(i, 2) * (band.zMax - band.zMin);
		// Thin out toward the far edge of the band so it fades into the clearing.
		if (hash(i, 3) > Math.min(1, (z - band.zMin) / 1.6 + 0.15)) continue;
		const y = heightAt(x, z) - 0.03;
		const h = 0.32 + hash(i, 4) * 0.38;
		const w = 0.045 + hash(i, 5) * 0.03;
		const a = hash(i, 6) * Math.PI;
		const dx = Math.cos(a) * w;
		const dz = Math.sin(a) * w;
		const lx = (hash(i, 7) - 0.5) * 0.5 * h;
		const lz = (hash(i, 8) - 0.5) * 0.3 * h;
		// Root pair, mid pair (narrower, leaning), tip.
		const r0 = [x - dx, y, z - dz];
		const r1 = [x + dx, y, z + dz];
		const m0 = [x - dx * 0.6 + lx * 0.4, y + h * 0.5, z - dz * 0.6 + lz * 0.4];
		const m1 = [x + dx * 0.6 + lx * 0.4, y + h * 0.5, z + dz * 0.6 + lz * 0.4];
		const tip = [x + lx, y + h, z + lz];
		const verts = [r0, r1, m1, r0, m1, m0, m0, m1, tip];
		const bends = [0, 0, 0.5, 0, 0.5, 0.5, 0.5, 0.5, 1];
		const tipColour = tipA.clone().lerp(tipB, hash(i, 9));
		verts.forEach((v, k) => {
			const o = n * 27 + k * 3;
			position.set(v, o);
			root.set([x, y, z], o);
			bend[n * 9 + k] = bends[k];
			const c = bends[k] === 0 ? base : bends[k] === 1 ? tipColour : mid;
			colour.set([c.r, c.g, c.b], o);
		});
		n++;
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(position.subarray(0, n * 27), 3));
	geometry.setAttribute('aRoot', new Float32BufferAttribute(root.subarray(0, n * 27), 3));
	geometry.setAttribute('aBend', new Float32BufferAttribute(bend.subarray(0, n * 9), 1));
	geometry.setAttribute('aColor', new Float32BufferAttribute(colour.subarray(0, n * 27), 3));
	const grass = new Mesh(
		geometry,
		valleyMaterial(uniforms, {
			vertexShader: GRASS_VERTEX,
			fragmentShader: GRASS_FRAGMENT,
			side: DoubleSide
		})
	);
	// The shader sways blades; static bounds could cull them at the screen edge.
	grass.frustumCulled = false;

	// Sparkles: small and sparse, in the grass and over the pool.
	const count = lowTier ? 26 : 48;
	const sp = new Float32Array(count * 3);
	const seeds = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const overPool = i % 4 === 0;
		const x = overPool
			? pool.x + (hash(i, 11) - 0.5) * pool.r * 1.6
			: (hash(i, 11) * 2 - 1) * band.halfWidth;
		const z = overPool
			? pool.z + (hash(i, 12) - 0.5) * pool.r * 1.2
			: band.zMin + hash(i, 12) * (band.zMax - band.zMin);
		const y = overPool ? pool.y + 0.12 : heightAt(x, z) + 0.25 + hash(i, 13) * 0.4;
		sp.set([x, y, z], i * 3);
		seeds[i] = hash(i, 14);
	}
	const sparkGeometry = new BufferGeometry();
	sparkGeometry.setAttribute('position', new Float32BufferAttribute(sp, 3));
	sparkGeometry.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1));
	const sparks = new Points(
		sparkGeometry,
		valleyMaterial(uniforms, { vertexShader: SPARK_VERTEX, fragmentShader: SPARK_FRAGMENT })
	);
	sparks.frustumCulled = false;
	return { grass, sparks };
}
