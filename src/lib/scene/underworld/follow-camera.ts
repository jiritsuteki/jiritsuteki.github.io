import { Vector3 } from 'three';
import { CAMERA_BOUNDS } from './world-map';

/**
 * Follow camera (Phase 3A): a fixed-yaw, high three-quarter view (38° down, looking -z toward
 * the waterfall end) that trails the horse with damping and a little lead in its heading. The
 * landing diorama hands over to it on the first input, blending over 0.8 s. The wheel zooms
 * (distance 9–20, default 13); before the hand-over the same zoom dollies the diorama.
 * Under reduced motion: no blend, no damping, no lead (direct follow).
 */

const PITCH = (38 * Math.PI) / 180;
export const FOLLOW_DISTANCE = 13;
const MIN = 9;
const MAX = 20;
/** 0 at the closest zoom … 1 at the farthest (read by the fog and the grass, never written). */
export const zoomFraction = (distance: number) =>
	Math.min(1, Math.max(0, (distance - MIN) / (MAX - MIN)));
const BLEND_SECONDS = 0.8;
/** Focus height above the hooves. */
const FOCUS_UP = 0.6;

export interface FollowCamera {
	/** 0 = diorama, 1 = following (eased). */
	readonly blend: number;
	readonly engaged: boolean;
	/** Current distance (zoom); diorama dolly = distance - FOLLOW_DISTANCE. */
	readonly distance: number;
	/** Zoom the distance is gliding toward. */
	readonly goal: number;
	engage(x: number, y: number, z: number): void;
	zoom(deltaPx: number): void;
	update(
		dt: number,
		pose: { x: number; y: number; z: number; heading: number; speed: number } | null,
		reduced: boolean
	): void;
	/** Writes the follow pose (eye, look-at point). */
	pose(eye: Vector3, look: Vector3): void;
}

export function createFollowCamera(): FollowCamera {
	const focus = new Vector3();
	let engaged = false;
	let t = 0;
	let distance = FOLLOW_DISTANCE;
	let goal = FOLLOW_DISTANCE;

	return {
		get blend() {
			return t * t * (3 - 2 * t);
		},
		get engaged() {
			return engaged;
		},
		get distance() {
			return distance;
		},
		get goal() {
			return goal;
		},
		engage(x, y, z) {
			if (engaged) return;
			engaged = true;
			focus.set(x, y + FOCUS_UP, z);
		},
		zoom(deltaPx) {
			goal = Math.min(MAX, Math.max(MIN, goal * Math.exp(deltaPx * 0.0012)));
		},
		update(dt, pose, reduced) {
			distance = reduced ? goal : distance + (goal - distance) * (1 - Math.exp(-dt * 8));
			if (!engaged || !pose) return;
			t = reduced ? 1 : Math.min(1, t + dt / BLEND_SECONDS);
			const lead = reduced ? 0 : Math.min(1.6, pose.speed * 0.22);
			const gx = pose.x + Math.sin(pose.heading) * lead;
			const gz = pose.z + Math.cos(pose.heading) * lead;
			const k = reduced ? 1 : 1 - Math.exp(-dt * 4.5);
			focus.x += (gx - focus.x) * k;
			focus.y += (pose.y + FOCUS_UP - focus.y) * k;
			focus.z += (gz - focus.z) * k;
			focus.x = Math.min(CAMERA_BOUNDS.x1, Math.max(CAMERA_BOUNDS.x0, focus.x));
			focus.z = Math.min(CAMERA_BOUNDS.z1, Math.max(CAMERA_BOUNDS.z0, focus.z));
		},
		pose(eye, look) {
			look.copy(focus);
			eye.set(0, Math.sin(PITCH), Math.cos(PITCH)).multiplyScalar(distance).add(focus);
		}
	};
}
