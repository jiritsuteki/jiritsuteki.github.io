import { Mesh, RingGeometry } from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { valleyMaterial, type ValleyPart, type ValleyUniforms } from './materials';

/**
 * Tap target marker (Phase 3A): a thin ring on the ground that widens and dissolves (dithered)
 * over 0.5 s, class sparkle. Reduced motion: a small dot that holds, then simply goes.
 */

const LIFE = 0.5;

const VERTEX = /* glsl */ `
uniform float uScale;
varying vec3 vWorld;
varying float vDepth;
void main() {
	vec4 world = modelMatrix * vec4(position * uScale, 1.0);
	vWorld = world.xyz;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const FRAGMENT = /* glsl */ `
uniform float uFade;
varying vec3 vWorld;
varying float vDepth;
void main() {
	if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > uFade) discard;
	CLASS_OUT(mix(ICE * 1.1, uFogColor, fogAmount(vDepth) * 0.4), ${CLASS.sparkle});
}
`;

export interface TargetMarker extends ValleyPart {
	readonly active: boolean;
	show(x: number, y: number, z: number): void;
	update(dt: number, reduced: boolean): void;
}

export function createTargetMarker(uniforms: ValleyUniforms): TargetMarker {
	const geometry = new RingGeometry(0.82, 1, 28);
	geometry.rotateX(-Math.PI / 2);
	const scale = { value: 0.3 };
	const fade = { value: 0 };
	const material = valleyMaterial(uniforms, {
		vertexShader: VERTEX,
		fragmentShader: FRAGMENT,
		uniforms: { uScale: scale, uFade: fade },
		depthWrite: false
	});
	const mesh = new Mesh(geometry, material);
	mesh.visible = false;
	mesh.frustumCulled = false;
	mesh.renderOrder = 2;
	let age = LIFE;

	return {
		meshes: [mesh],
		get active() {
			return age < LIFE;
		},
		show(x, y, z) {
			mesh.position.set(x, y + 0.04, z);
			age = 0;
			mesh.visible = true;
		},
		update(dt, reduced) {
			if (age >= LIFE) return;
			age = Math.min(LIFE, age + dt);
			const t = age / LIFE;
			mesh.visible = age < LIFE;
			// The reduced dot: the ring scaled down so its hole closes to a speck.
			scale.value = reduced ? 0.16 : 0.3 + 0.6 * (1 - (1 - t) * (1 - t));
			fade.value = reduced ? 1 : 1 - t;
		}
	};
}
