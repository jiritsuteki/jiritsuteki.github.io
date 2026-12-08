import {
	BufferGeometry,
	CircleGeometry,
	DoubleSide,
	Float32BufferAttribute,
	Mesh,
	PlaneGeometry,
	type Color
} from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { displayColor } from '../color';
import { KEEP_CLASS, valleyMaterial, type ValleyUniforms } from './materials';
import { heightAt, VALLEY } from './terrain';

/**
 * Waterfall (curved vertical strip, two scrolling noise layers + white streaks), the shallow
 * pool with a foam band at the rim, and one merged billboard draw for mist and lantern halos
 * (camera-facing quads, additive, keep-class blending, no depth write). No reflections.
 */

const WATER_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
varying float vDepth;
void main() {
	vUv = uv;
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const NOISE = /* glsl */ `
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

const FALL_FRAGMENT = /* glsl */ `
${NOISE}
varying vec2 vUv;
varying vec3 vWorld;
varying float vDepth;
void main() {
	// uv.y = 1 at the lip, 0 at the pool; the flow runs down and speeds up as it falls.
	float fallT = 1.0 - vUv.y;
	float flow = uTime * 1.3 + fallT * fallT * 0.8;
	float a = n21(vec2(vUv.x * 11.0, vUv.y * 2.2 + flow));
	float b = n21(vec2(vUv.x * 27.0 + 3.0, vUv.y * 4.5 + flow * 1.7));
	float s = a * 0.6 + b * 0.4;
	vec3 col = mix(vec3(0.46, 0.64, 0.8), vec3(0.8, 0.9, 0.98), smoothstep(0.35, 0.7, s));
	// White streaks by thresholding the fast layer.
	col = mix(col, vec3(0.95, 0.98, 1.0), smoothstep(0.66, 0.8, b) * 0.85);
	float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
	col *= 0.5 + 0.5 * edge;
	CLASS_OUT(mix(col, uFogColor, fogAmount(vDepth) * 0.6), ${CLASS.water});
}
`;

const POOL_FRAGMENT = /* glsl */ `
${NOISE}
varying vec2 vUv;
varying vec3 vWorld;
varying float vDepth;
void main() {
	vec2 q = vUv - 0.5;
	float r = length(q) * 2.0;
	float ripple = n21(vec2(r * 9.0 - uTime * 0.9, atan(q.y, q.x) * 2.0)) * 0.6
		+ n21(q * 14.0 + vec2(uTime * 0.2, -uTime * 0.15)) * 0.4;
	vec3 col = mix(vec3(0.06, 0.12, 0.19), vec3(0.15, 0.26, 0.37), ripple * 0.6);
	// Foam band at the rim and a churn where the fall lands (back of the pool, +v).
	float rim = smoothstep(0.78, 0.97, r) * (0.55 + 0.45 * ripple);
	float churn = smoothstep(0.42, 0.0, length(q - vec2(0.0, 0.36))) * (0.7 + 0.3 * ripple);
	col = mix(col, vec3(0.74, 0.85, 0.94), max(rim * 0.7, churn));
	CLASS_OUT(mix(col, uFogColor, fogAmount(vDepth)), ${CLASS.water});
}
`;

const BILLBOARD_VERTEX = /* glsl */ `
attribute vec3 aCentre;
attribute vec2 aCorner;
attribute vec3 aColor;
attribute vec3 aParams; // size, seed, drift
varying vec2 vCorner;
varying vec3 vColor;
varying float vDepth;
void main() {
	vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
	vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
	vec3 c = aCentre;
	float seed = aParams.y;
	c.x += sin(uTime * 0.19 + seed * 6.28) * 0.7 * aParams.z;
	c.y += (fract(uTime * 0.025 + seed) - 0.5) * 1.2 * aParams.z;
	c.z += cos(uTime * 0.13 + seed * 3.1) * 0.4 * aParams.z;
	vec3 p = c + (right * aCorner.x + up * aCorner.y) * aParams.x;
	vCorner = aCorner;
	// Mist fades in and out over its slow rise; halos (drift 0) stay steady.
	float life = mix(1.0, sin(fract(uTime * 0.025 + seed) * 3.14159), aParams.z);
	vColor = aColor * life;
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
}

export function createWater(
	uniforms: ValleyUniforms,
	options: { lowTier: boolean; halos: Billboard[] }
) {
	const { pool, fall } = VALLEY;
	const meshes: Mesh[] = [];

	// Waterfall: strip from the lip down the gully to the pool, bulging slightly forward.
	const fallGeometry = new PlaneGeometry(fall.width, 1, 1, 32);
	const fp = fallGeometry.attributes.position;
	const lipY = heightAt(fall.x, fall.topZ) + 0.15;
	for (let i = 0; i < fp.count; i++) {
		const t = 0.5 - fp.getY(i); // 0 at the lip, 1 at the pool
		const z = fall.topZ + (fall.footZ - fall.topZ) * t + Math.sin(Math.PI * t) * 0.45 + 0.35;
		const y = lipY + (pool.y - lipY) * Math.pow(t, 1.15);
		fp.setXYZ(i, fp.getX(i) * (0.85 + t * 0.35), y, z);
	}
	fallGeometry.computeVertexNormals();
	meshes.push(
		new Mesh(
			fallGeometry,
			valleyMaterial(uniforms, {
				vertexShader: WATER_VERTEX,
				fragmentShader: FALL_FRAGMENT,
				side: DoubleSide
			})
		)
	);

	// Pool: a flat disc slightly larger than the basin's waterline.
	const poolGeometry = new CircleGeometry(pool.r, options.lowTier ? 36 : 56);
	poolGeometry.rotateX(-Math.PI / 2);
	poolGeometry.translate(pool.x, pool.y, pool.z);
	meshes.push(
		new Mesh(
			poolGeometry,
			valleyMaterial(uniforms, { vertexShader: WATER_VERTEX, fragmentShader: POOL_FRAGMENT })
		)
	);

	// Mist around the fall's foot and over the pool, plus the lantern halos: one draw.
	const mistColour = displayColor('#9fb3c6');
	const mist: Billboard[] = Array.from({ length: options.lowTier ? 50 : 84 }, (_, i) => {
		const r = Math.sqrt(hash(i, 1)) * (pool.r + 1.2);
		const a = hash(i, 2) * Math.PI * 2;
		const x = pool.x + Math.cos(a) * r * 1.3;
		const z = pool.z - 0.9 + Math.sin(a) * r * 0.8;
		return {
			centre: { x, y: pool.y + 0.4 + hash(i, 3) * 1.8, z },
			size: 0.8 + hash(i, 4) * 1.5,
			colour: mistColour,
			strength: 0.07 + hash(i, 5) * 0.06,
			seed: hash(i, 6),
			drift: 1
		};
	});
	const items = [...mist, ...options.halos];
	const quad = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
	const centre = new Float32Array(items.length * 18);
	const corner = new Float32Array(items.length * 12);
	const colour = new Float32Array(items.length * 18);
	const params = new Float32Array(items.length * 18);
	items.forEach((item, k) => {
		for (let v = 0; v < 6; v++) {
			const o = k * 6 + v;
			centre.set([item.centre.x, item.centre.y, item.centre.z], o * 3);
			corner.set([quad[v * 2], quad[v * 2 + 1]], o * 2);
			colour.set(
				[
					item.colour.r * item.strength,
					item.colour.g * item.strength,
					item.colour.b * item.strength
				],
				o * 3
			);
			params.set([item.size, item.seed, item.drift], o * 3);
		}
	});
	const boards = new BufferGeometry();
	boards.setAttribute('position', new Float32BufferAttribute(centre, 3));
	boards.setAttribute('aCentre', new Float32BufferAttribute(centre, 3));
	boards.setAttribute('aCorner', new Float32BufferAttribute(corner, 2));
	boards.setAttribute('aColor', new Float32BufferAttribute(colour, 3));
	boards.setAttribute('aParams', new Float32BufferAttribute(params, 3));
	const billboards = new Mesh(
		boards,
		valleyMaterial(uniforms, {
			...KEEP_CLASS,
			vertexShader: BILLBOARD_VERTEX,
			fragmentShader: BILLBOARD_FRAGMENT
		})
	);
	billboards.frustumCulled = false;
	billboards.renderOrder = 2;
	meshes.push(billboards);
	return meshes;
}
