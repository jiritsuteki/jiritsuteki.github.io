import { heightAt, walkable, waterAt } from '../terrain';
import { HORSE_START, SOFT_BLOCKS } from '../world-map';
import { MOTION } from './gait';
import type { HorsePose } from './horse';

/**
 * Horse movement. Phase 3A: keys give a world direction (screen-relative; the follow camera
 * looks down -z, so "up" is -z), Shift gallops; a click sets a target the horse trots to,
 * steering round obstacles with a short look-ahead and giving up when it stops making progress.
 * Collision reads the baked walkable distance: a blocked step slides along the obstacle (its
 * gradient) instead of stopping dead. Wading (inside the creek or pool) slows it.
 * Phase 3B: soft blocks (`SOFT_BLOCKS`, the Sealed Gate first) ease the speed down while the
 * horse heads into one and hold it still a little in front: no bounce, no push.
 *
 * Adım 3 (motion): input only sets a goal heading and a cruise speed. The horse always moves
 * along its nose (no sideways slide); its yaw rate is a spring toward the goal, capped by
 * speed / turn radius (almost on the spot at a walk, a wide arc at the gallop), and a goal far
 * off the nose slows it so it turns tighter. Speed follows a critically damped spring, so
 * starting and stopping are S-curves. Tunables: `MOTION` in ./gait.ts.
 */

const { speed: SPEED, radius: RADII } = MOTION;
/** Body radius kept clear of obstacles. */
const RADIUS = 0.45;
const ARRIVE = 0.35;
/** Click targets: walk the last stretch, and brake early enough to stop on the spot. */
const WALK_NEAR = 2.2;
const ARRIVE_EASE = 1.4;
/** Braking while pushing into a wall (u/s²). */
const BLOCKED = 12;

/**
 * Who rides (Phase 3C hook): only 'mounted' is used so far; dismounting, walking on foot,
 * mounting and the cursed-ground sinking come with Phase 3C.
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
	/** Drops keys and target: the horse eases to a stop (Phase 3C: dismount, whistle). */
	halt(): void;
	update(dt: number, reduced: boolean): void;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));

/** Turn radius at a ground speed: walk → trot → gallop, linear between the cruise speeds. */
function turnRadius(speed: number) {
	if (speed <= SPEED.walk) return RADII.walk;
	if (speed <= SPEED.trot)
		return lerp(RADII.walk, RADII.trot, (speed - SPEED.walk) / (SPEED.trot - SPEED.walk));
	return lerp(RADII.trot, RADII.gallop, (speed - SPEED.trot) / (SPEED.gallop - SPEED.trot));
}

/** Yaw rate cap (rad/s): pivots from a standstill, then speed / radius. */
function yawCap(speed: number) {
	const pivot = MOTION.pivot * Math.max(0, 1 - speed / SPEED.walk);
	return Math.min(MOTION.maxYawRate, Math.max(pivot, speed / turnRadius(speed)));
}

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
		speed: 0,
		turn: 0,
		accel: 0,
		steer: 0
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

	/** Goal heading and cruise speed from the keys or the click target (want 0 = no intent). */
	function intent(dt: number): { goal: number; want: number } {
		if (keyX !== 0 || keyZ !== 0)
			return { goal: Math.atan2(keyX, keyZ), want: gallop ? SPEED.gallop : SPEED.trot };
		if (!target) return { goal: pose.heading, want: 0 };
		const dx = target.x - pose.x;
		const dz = target.z - pose.z;
		const dist = Math.hypot(dx, dz);
		if (dist < ARRIVE) {
			target = null;
			return { goal: pose.heading, want: 0 };
		}
		let goal = Math.atan2(dx, dz);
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
		let want: number = gallop ? SPEED.gallop : dist < WALK_NEAR ? SPEED.walk : SPEED.trot;
		// Ease into the stop instead of braking past the mark.
		want = Math.min(want, Math.max(SPEED.walk * 0.5, dist * ARRIVE_EASE));
		// Give up when no progress is made for 1.5 s (target behind a wall); turning on the
		// spot toward it is not a stall.
		if (dist < best - 0.1) {
			best = dist;
			stall = 0;
		} else if (Math.abs(wrap(goal - pose.heading)) < 0.8 && (stall += dt) > 1.5) {
			target = null;
			return { goal: pose.heading, want: 0 };
		}
		return { goal, want };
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
		halt() {
			keyX = 0;
			keyZ = 0;
			target = null;
		},
		update(dt, reduced) {
			dt = Math.min(dt, 0.05);
			const wish = intent(dt);
			let want = wish.want;
			const steer = want > 0 ? wrap(wish.goal - pose.heading) : 0;
			const water = waterAt(pose.x, pose.z);
			if (water < -0.15) want *= MOTION.wade;
			if (want > 0) {
				// A goal far off the nose slows the horse: tighter radius, no skid.
				want *= Math.max(MOTION.turnSlow, Math.cos(Math.min(Math.abs(steer), Math.PI / 2)));
				want *= softBlock(pose.x, pose.z, pose.heading);
			}
			// Yaw: a spring toward steer × gain, capped by the speed's turn radius.
			const cap = yawCap(pose.speed);
			const rate = Math.max(-cap, Math.min(cap, steer * MOTION.steerGain));
			pose.turn = reduced
				? rate
				: pose.turn +
					(rate - pose.turn) * (1 - Math.exp(-dt / (MOTION.yawSmooth * (wish.want > 0 ? 1 : 0.5))));
			pose.turn = Math.max(-cap, Math.min(cap, pose.turn));
			pose.heading = wrap(pose.heading + pose.turn * dt);
			pose.steer = steer;
			// Speed: critically damped spring (S-curve start and stop).
			const w = want > pose.speed ? MOTION.spring.start : MOTION.spring.stop;
			pose.accel += (w * w * (want - pose.speed) - 2 * w * pose.accel) * dt;
			pose.speed += pose.accel * dt;
			if (pose.speed <= 0.01 && want === 0) {
				pose.speed = 0;
				pose.accel = 0;
			} else if (pose.speed < 0) {
				pose.speed = 0;
				pose.accel = Math.max(0, pose.accel);
			}
			if (pose.speed > 0) {
				// Always along the nose: velocity = speed × heading.
				const d = pose.speed * dt;
				const moved = step(Math.sin(pose.heading) * d, Math.cos(pose.heading) * d);
				if (moved < d * 0.3) {
					pose.speed = Math.max(0, pose.speed - BLOCKED * dt);
					pose.accel = Math.min(0, pose.accel);
				}
			}
			const ground = heightAt(pose.x, pose.z);
			pose.y = reduced ? ground : pose.y + (ground - pose.y) * (1 - Math.exp(-dt * 14));
			wading = water < 0 ? { x: pose.x, z: pose.z, speed: pose.speed } : null;
		}
	};
}
