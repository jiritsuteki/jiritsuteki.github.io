import {
	AdditiveBlending,
	BufferGeometry,
	Float32BufferAttribute,
	Mesh,
	OrthographicCamera,
	PerspectiveCamera,
	PlaneGeometry,
	Points,
	Scene,
	ShaderMaterial,
	type WebGLRenderer
} from 'three';
import type { SceneLayer } from './types';

/**
 * Phase 1 placeholder: a dark valley mood behind the 2D content. Its own lazy chunk; Phase 2
 * replaces it with the real valley and keeps an ASCII post-process inside `render()`.
 */

const BACKDROP_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BACKDROP_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uAspect;
varying vec2 vUv;

float ridge(float x, float seed, float height) {
	return height + 0.045 * sin(x * 3.1 + seed) + 0.025 * sin(x * 7.3 + seed * 2.0)
		+ 0.012 * sin(x * 15.0 + seed * 3.0);
}

void main() {
	vec2 uv = vUv;
	float x = (uv.x - 0.5) * uAspect;
	vec3 top = vec3(0.016, 0.014, 0.024);
	vec3 low = vec3(0.05, 0.034, 0.03);
	vec3 col = mix(low, top, smoothstep(0.1, 0.95, uv.y));

	// Slow fog bands drifting through the valley.
	float fog = 0.5 + 0.5 * sin(x * 2.2 + uTime * 0.05) * sin(uv.y * 9.0 - uTime * 0.03);
	col += vec3(0.03, 0.022, 0.02) * fog * smoothstep(0.75, 0.25, uv.y);

	// Two layered ridges: far ones lighter (haze), near ones near-black.
	float far = ridge(x, 1.7, 0.42);
	float near = ridge(x * 1.3, 4.2, 0.26);
	col = mix(col, vec3(0.03, 0.026, 0.032), smoothstep(far + 0.004, far - 0.004, uv.y) * 0.85);
	col = mix(col, vec3(0.008, 0.007, 0.01), smoothstep(near + 0.004, near - 0.004, uv.y));

	// Warm glow low in the valley.
	float glow = exp(-pow((uv.y - 0.24) * 5.5, 2.0)) * exp(-pow(x * 0.9, 2.0));
	col += vec3(0.07, 0.035, 0.015) * glow;
	gl_FragColor = vec4(col, 1.0);
}
`;

const MOTE_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
attribute float aSeed;
varying float vGlow;
void main() {
	vec3 p = position;
	float rise = mod(p.y + uTime * (0.05 + aSeed * 0.07), 6.0) - 3.0;
	p.y = rise;
	p.x += sin(uTime * 0.3 + aSeed * 20.0) * 0.25;
	vec4 view = modelViewMatrix * vec4(p, 1.0);
	vGlow = (0.35 + 0.65 * aSeed) * smoothstep(-3.0, -1.5, rise) * (1.0 - smoothstep(1.5, 3.0, rise));
	gl_PointSize = (2.0 + aSeed * 4.0) * uPixelRatio * (6.0 / max(1.0, -view.z));
	gl_Position = projectionMatrix * view;
}
`;

const MOTE_FRAGMENT = /* glsl */ `
varying float vGlow;
void main() {
	float r = length(gl_PointCoord - 0.5);
	float a = (1.0 - smoothstep(0.0, 0.5, r)) * vGlow;
	gl_FragColor = vec4(vec3(1.0, 0.62, 0.3) * a, a);
}
`;

export function createUnderworldLayer(): SceneLayer {
	const backdropScene = new Scene();
	const flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
	const backdropGeometry = new PlaneGeometry(2, 2);
	const backdropMaterial = new ShaderMaterial({
		vertexShader: BACKDROP_VERTEX,
		fragmentShader: BACKDROP_FRAGMENT,
		uniforms: { uTime: { value: 0 }, uAspect: { value: 1 } },
		depthTest: false,
		depthWrite: false
	});
	const backdrop = new Mesh(backdropGeometry, backdropMaterial);
	backdrop.frustumCulled = false;
	backdropScene.add(backdrop);

	const scene = new Scene();
	const camera = new PerspectiveCamera(55, 1, 0.1, 50);
	camera.position.set(0, 0, 6);
	const count = 90;
	const positions = new Float32Array(count * 3);
	const seeds = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const s = (Math.sin(i * 91.7) * 43758.5453) % 1;
		const seed = Math.abs(s);
		positions[i * 3] = (Math.abs(Math.sin(i * 12.9898)) * 2 - 1) * 6;
		positions[i * 3 + 1] = Math.abs(Math.sin(i * 4.1414)) * 6 - 3;
		positions[i * 3 + 2] = -Math.abs(Math.sin(i * 7.233)) * 8;
		seeds[i] = seed;
	}
	const moteGeometry = new BufferGeometry();
	moteGeometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
	moteGeometry.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1));
	const moteMaterial = new ShaderMaterial({
		vertexShader: MOTE_VERTEX,
		fragmentShader: MOTE_FRAGMENT,
		uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 } },
		transparent: true,
		depthWrite: false,
		blending: AdditiveBlending
	});
	const motes = new Points(moteGeometry, moteMaterial);
	motes.frustumCulled = false;
	scene.add(motes);
	let time = 0;
	let reduced = false;

	return {
		init() {},
		resize(width, height, dpr) {
			camera.aspect = width / Math.max(1, height);
			camera.updateProjectionMatrix();
			backdropMaterial.uniforms.uAspect.value = camera.aspect;
			moteMaterial.uniforms.uPixelRatio.value = dpr;
		},
		update(_now, dt) {
			if (!reduced) time += dt;
			backdropMaterial.uniforms.uTime.value = time;
			moteMaterial.uniforms.uTime.value = time + 40;
		},
		render(renderer: WebGLRenderer) {
			const autoClear = renderer.autoClear;
			renderer.render(backdropScene, flat);
			renderer.autoClear = false;
			renderer.render(scene, camera);
			renderer.autoClear = autoClear;
		},
		setReducedMotion(value) {
			reduced = value;
		},
		dispose() {
			backdropScene.remove(backdrop);
			scene.remove(motes);
			backdropGeometry.dispose();
			backdropMaterial.dispose();
			moteGeometry.dispose();
			moteMaterial.dispose();
		}
	};
}
