import { heightAt, walkable, waterAt } from '../terrain';
import { HORSE_START, SOFT_BLOCKS } from '../world-map';
import type { HorsePose } from './horse';

/**
 * Horse movement (Phase 3A): keys give a world direction (screen-relative; the follow camera
 * looks down -z, so "up" is -z), Shift gallops; a click sets a target the horse trots to,
 * steering round obstacles with a short look-ahead and giving up when it stops making progress.
 * Collision reads the baked walkable distance: a blocked step slides along the obstacle (its
 * gradient) instead of stopping dead. Wading (inside the creek or pool) slows it to 0.7×.
 * Phase 3B: soft blocks (`SOFT_BLOCKS`, the Sealed Gate first) ease the speed down while the
 * horse heads into one and hold it still a little in front: no bounce, no push.
 */

export const WALK = 1.5;
export const TROT = 2.9;
export const GALLOP = 6.8;
const WADE = 0.7;
/** Body radius kept clear of obstacles. */
const RADIUS = 0.45;
const ACCEL = 5.5;
const DECEL = 7.5;
const TURN = 4.6;
const TURN_GALLOP = 2.8;
const ARRIVE = 0.35;

/**
 * Who rides (Phase 3C hook): 3B only uses 'mounted'; dismounting, walking on foot, mounting and
 * the cursed-ground sinking come with Phase 3C.
 */
export type RiderState = 'mounted' | 'dismounting' | 'onFoot' | 'mounting' | 'cursed';

export interface HorseController {
	readonly pose: HorsePose;
	/** Inside the water this frame (for hoof foam), else null. */
	readonly wading: { x: number; z: number; speed: number } | null;
	readonly target: { x: number; z: number } | null;
	riderState: RiderState;
	/** World direction from the keys (length ≤ 1; 0,0 = none) and the gallop modifier. */
	setKeys(x: number, z: number, gallop: boolean): void;
	setTarget(x: number, z: number): void;
	update(dt: number, reduced: boolean): void;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function gradient(x: number, z: number): [number, number] {
	const e = 0.2;
	const gx = walkable(x + e, z) - walkable(x - e, z);
	const gz = walkable(x, z + e) - walkable(x, z - e);
	const len = Math.hypot(gx, gz) || 1;
	return [gx / len, gz / len];
}

const clear = (x: number, z: number) => walkable(x, z) < -RADIUS;

/**
 * Speed factor from the soft blocks: 1 when free, easing to 0 between `radius` and `stop` from
 * a block's centre, but only for the part of the heading that points into it (turning away is
 * always free).
 */
function softBlock(x: number, z: number, heading: number) {
	let k = 1;
	for (const b of SOFT_BLOCKS) {
		const dx = b.x - x;
		const dz = b.z - z;
		const d = Math.hypot(dx, dz);
		if (d >= b.radius) continue;
		const toward = d > 1e-3 ? (Math.sin(heading) * dx + Math.cos(heading) * dz) / d : 1;
		if (toward <= 0) continue;
		const t = Math.min(1, Math.max(0, (d - b.stop) / (b.radius - b.stop)));
		const ease = t * t * (3 - 2 * t);
		k = Math.min(k, 1 - toward * (1 - ease));
	}
	return k;
}

export function createHorseController(): HorseController {
	const pose: HorsePose = {
		x: HORSE_START.x,
		y: heightAt(HORSE_START.x, HORSE_START.z),
		z: HORSE_START.z,
		heading: HORSE_START.heading,
		speed: 0
	};
	let keyX = 0;
	let keyZ = 0;
	let gallop = false;
	let target: { x: number; z: number } | null = null;
	let wading: HorseController['wading'] = null;
	let best = Infinity;
	let stall = 0;

	/** Moves by (mx, mz), sliding along whatever blocks the way. Returns the distance moved. */
	function step(mx: number, mz: number) {
		let nx = pose.x + mx;
		let nz = pose.z + mz;
		if (!clear(nx, nz)) {
			const [gx, gz] = gradient(nx, nz);
			const into = mx * gx + mz * gz;
			if (into > 0) {
				mx -= gx * into;
				mz -= gz * into;
			}
			nx = pose.x + mx;
			nz = pose.z + mz;
			if (!clear(nx, nz)) {
				// Pushed back out along the gradient, else no move at all.
				nx -= gx * 0.04;
				nz -= gz * 0.04;
				if (!clear(nx, nz)) return 0;
			}
		}
		const moved = Math.hypot(nx - pose.x, nz - pose.z);
		pose.x = nx;
		pose.z = nz;
		return moved;
	}

	return {
		pose,
		get wading() {
			return wading;
		},
		get target() {
			return target;
		},
		riderState: 'mounted' as RiderState,
		setKeys(x, z, g) {
			keyX = x;
			keyZ = z;
			gallop = g;
			if (x !== 0 || z !== 0) target = null;
		},
		setTarget(x, z) {
			target = { x, z };
			best = Infinity;
			stall = 0;
		},
		update(dt, reduced) {
			dt = Math.min(dt, 0.05);
			let want = 0;
			let goal = pose.heading;
			if (keyX !== 0 || keyZ !== 0) {
				goal = Math.atan2(keyX, keyZ);
				want = gallop ? GALLOP : TROT;
			} else if (target) {
				const dx = target.x - pose.x;
				const dz = target.z - pose.z;
				const dist = Math.hypot(dx, dz);
				if (dist < ARRIVE) {
					target = null;
				} else {
					goal = Math.atan2(dx, dz);
					// Look ahead: a blocked probe bends the heading to the clearer side.
					const probe = Math.min(1.6, dist);
					const ahead = (a: number) =>
						walkable(pose.x + Math.sin(a) * probe, pose.z + Math.cos(a) * probe);
					if (ahead(goal) > -RADIUS) {
						for (const turn of [0.5, 1.0, 1.5]) {
							const l = ahead(goal + turn);
							const r = ahead(goal - turn);
							if (Math.min(l, r) < -RADIUS) {
								goal += l < r ? turn : -turn;
								break;
							}
						}
					}
					want = gallop ? GALLOP : dist < 2.2 ? WALK : TROT;
					// Give up when no progress is made for 1.5 s (target behind a wall).
					if (dist < best - 0.1) {
						best = dist;
						stall = 0;
					} else if ((stall += dt) > 1.5) {
						target = null;
						want = 0;
					}
				}
			}
			const water = waterAt(pose.x, pose.z);
			if (water < -0.15) want *= WADE;
			const diff = wrap(goal - pose.heading);
			if (want > 0) {
				const rate = pose.speed > TROT + 0.5 ? TURN_GALLOP : TURN;
				pose.heading = wrap(pose.heading + Math.sign(diff) * Math.min(Math.abs(diff), rate * dt));
				// Sharp turns slow the horse down instead of skidding sideways.
				want *= Math.max(0.2, Math.cos(Math.min(Math.abs(diff), Math.PI / 2)));
				want *= softBlock(pose.x, pose.z, pose.heading);
			}
			const rate = want > pose.speed ? ACCEL : DECEL;
			pose.speed += Math.sign(want - pose.speed) * Math.min(Math.abs(want - pose.speed), rate * dt);
			if (pose.speed > 0.01) {
				const d = pose.speed * dt;
				const moved = step(Math.sin(pose.heading) * d, Math.cos(pose.heading) * d);
				if (moved < d * 0.3) pose.speed = Math.max(0, pose.speed - DECEL * 2 * dt);
			} else pose.speed = 0;
			const ground = heightAt(pose.x, pose.z);
			pose.y = reduced ? ground : pose.y + (ground - pose.y) * (1 - Math.exp(-dt * 14));
			wading = water < 0 ? { x: pose.x, z: pose.z, speed: pose.speed } : null;
		}
	};
}
