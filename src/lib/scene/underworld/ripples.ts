import { BufferGeometry, Float32BufferAttribute, Points, Sphere, Vector3, Vector4 } from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { WATER_Y } from './layout';
import { valleyMaterial, type ValleyPart, type ValleyUniforms } from './materials';

/**
 * Hoof splashes (Phase 3A): while the horse wades, each stride drops an expanding ring into the
 * water surface's ring list (`uRipples`, the last few positions, drawn by water-surface.ts as
 * foam bands) and flicks a few foam droplets (one small `Points` pool, class water, so the ASCII
 * pass sparkles them). Ring age runs on `uClock`, a clock that keeps going under reduced motion
 * (where rings stay short), unlike `uTime`.
 */

export const RIPPLE_SLOTS = 6;
const DROPS = 48;

export interface RippleUniforms {
	uRipples: { value: Vector4[] };
	uClock: { value: number };
}

export function createRippleUniforms(): RippleUniforms {
	return {
		uRipples: { value: Array.from({ length: RIPPLE_SLOTS }, () => new Vector4(0, 0, -99, 0)) },
		uClock: { value: 0 }
	};
}

const VERTEX = /* glsl */ `
attribute float aLife;
varying float vLife;
varying float vDepth;
void main() {
	vLife = aLife;
	vec4 view = viewMatrix * vec4(position, 1.0);
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
	gl_PointSize = aLife > 0.0 ? 2.0 + 2.0 * aLife : 0.0;
}
`;

const FRAGMENT = /* glsl */ `
varying float vLife;
varying float vDepth;
void main() {
	if (vLife <= 0.0) discard;
	vec3 col = mix(vec3(0.55, 0.68, 0.82), vec3(0.95, 0.98, 1.0), vLife);
	CLASS_OUT(mix(col, uFogColor, fogAmount(vDepth) * 0.5), ${CLASS.water});
}
`;

export interface Ripples extends ValleyPart {
	/** Advances droplets and rings; `wading` = hoof positions in water this frame, if any. */
	update(
		dt: number,
		clock: number,
		hoof: { x: number; z: number; speed: number } | null,
		reduced: boolean
	): void;
}

export function createRipples(uniforms: ValleyUniforms, ripple: RippleUniforms): Ripples {
	const position = new Float32Array(DROPS * 3);
	const life = new Float32Array(DROPS);
	const velocity = new Float32Array(DROPS * 3);
	const geometry = new BufferGeometry();
	const posAttr = new Float32BufferAttribute(position, 3);
	const lifeAttr = new Float32BufferAttribute(life, 1);
	geometry.setAttribute('position', posAttr);
	geometry.setAttribute('aLife', lifeAttr);
	geometry.boundingSphere = new Sphere(new Vector3(), 1e5);
	const points = new Points(
		geometry,
		valleyMaterial(uniforms, { vertexShader: VERTEX, fragmentShader: FRAGMENT })
	);
	points.frustumCulled = false;
	let next = 0;
	let slot = 0;
	let stride = 0;
	let active = false;

	return {
		meshes: [points],
		update(dt, clock, hoof, reduced) {
			ripple.uClock.value = clock;
			if (hoof && hoof.speed > 0.2) {
				// One ring + a few droplets per stride; strides come faster at speed.
				stride -= dt * (1.2 + hoof.speed * 0.55);
				if (stride <= 0) {
					stride = 1;
					const strength = Math.min(1, 0.45 + hoof.speed * 0.12);
					ripple.uRipples.value[slot].set(
						hoof.x,
						hoof.z,
						clock,
						reduced ? strength * 0.6 : strength
					);
					slot = (slot + 1) % RIPPLE_SLOTS;
					if (!reduced) {
						for (let k = 0; k < 5; k++) {
							const i = next;
							next = (next + 1) % DROPS;
							const a = Math.random() * Math.PI * 2;
							const s = 0.4 + Math.random() * 0.9 + hoof.speed * 0.08;
							position.set(
								[hoof.x + Math.cos(a) * 0.25, WATER_Y + 0.05, hoof.z + Math.sin(a) * 0.25],
								i * 3
							);
							velocity.set(
								[Math.cos(a) * s * 0.5, 1.2 + Math.random() * 1.4, Math.sin(a) * s * 0.5],
								i * 3
							);
							life[i] = 1;
						}
						active = true;
					}
				}
			}
			if (!active) return;
			let alive = false;
			for (let i = 0; i < DROPS; i++) {
				if (life[i] <= 0) continue;
				life[i] = Math.max(0, life[i] - dt * 1.8);
				velocity[i * 3 + 1] -= 6 * dt;
				position[i * 3] += velocity[i * 3] * dt;
				position[i * 3 + 1] += velocity[i * 3 + 1] * dt;
				position[i * 3 + 2] += velocity[i * 3 + 2] * dt;
				if (position[i * 3 + 1] < WATER_Y) life[i] = 0;
				alive ||= life[i] > 0;
			}
			posAttr.needsUpdate = true;
			lifeAttr.needsUpdate = true;
			active = alive;
		}
	};
}
