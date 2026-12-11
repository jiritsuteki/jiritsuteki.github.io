import {
	AnimationClip,
	type Interpolant,
	KeyframeTrack,
	Quaternion,
	QuaternionKeyframeTrack,
	VectorKeyframeTrack
} from 'three';

/**
 * Horse motion tuning (Adım 3), in one place: every number that shapes how the horse moves,
 * turns, leans and idles lives here, so feedback is a one-line change. Units: world units (the
 * horse is 1.25 tall), seconds, radians.
 *
 * Also the measured facts about the Quaternius clips (`MEASURED`) and the synthesized trot.
 */

export const MOTION = {
	/** Cruise speeds (u/s): click-walk near a target, keyboard / click trot, Shift gallop. */
	speed: { walk: 0.9, trot: 2.9, gallop: 6.8 },
	/** In the creek or pool. */
	wade: 0.7,
	/**
	 * Start / stop: speed follows a critically damped spring (an S-curve, no snap). Higher =
	 * quicker. `stop` brakes, `start` pulls away, `turn` slows into a sharp turn.
	 */
	spring: { start: 3.4, stop: 4.8 },
	/**
	 * Turn radius (u) by gait: almost on the spot at a walk, a wide arc at the gallop. The yaw
	 * rate cap is speed / radius, never above `maxYawRate`, and at a standstill `pivot`.
	 */
	radius: { walk: 0.32, trot: 1.3, gallop: 3.8 },
	maxYawRate: 3.2,
	pivot: 2.2,
	/** Yaw rate spring: rate = steer × gain (capped), smoothed over `yawSmooth` s. */
	steerGain: 3.2,
	yawSmooth: 0.14,
	/**
	 * A goal far off the nose slows the horse so it turns tighter (at 180° it walks round):
	 * speed × max(min, cos(angle)).
	 */
	turnSlow: 0.32,
	/** Body bank into the turn: rad per (u/s × rad/s), capped. */
	bank: { gain: 0.013, max: 0.13, smooth: 0.18 },
	/** Neck and head lead the turn (rad): from the steer angle and the yaw rate, capped. */
	headLead: { steer: 0.32, yaw: 0.06, max: 0.2, smooth: 0.12 },
	/** Rider lean back while braking (rad at full braking) and forward with speed. */
	rider: { forward: 0.28, back: 0.2, brake: 6 },
	/** Gait bands (u/s, smoothstep from → to). */
	band: { move: [0.05, 0.35], trot: [1.3, 2.1], gallop: [3.6, 5.4] },
	/** Idle variations (s between, random range) while standing; never under reduced motion. */
	idle: {
		headToss: [6, 12],
		tail: [3.5, 8],
		weightShift: [8, 15],
		eat: [12, 20],
		firstEat: 10
	}
} as const;

/**
 * Measured from horse.glb (scratch sampler, Adım 3: skinned hoof vertices over each clip, in the
 * game's scale). `ref` = ground speed at which the stance hooves do not slide at time scale 1
 * (mean of the four legs). `land` = when each hoof touches down, as a fraction of the cycle, from
 * the front-right landing (so every gait shares one phase: footfalls stay aligned in a
 * cross-fade).
 */
export const MEASURED = {
	/** Front hooves stroke at 0.54, hind at 0.62 (the clip's own slight mismatch). */
	walk: { ref: 0.58, land: { FR: 0, BL: 0.19, FL: 0.45, BR: 0.71 } },
	gallop: { ref: 2.76, land: { FR: 0, FL: 0.2, BR: 0.61, BL: 0.77 } },
	/** Synthesized (`buildTrot`): diagonal pairs land together, half a cycle apart. */
	trot: { ref: 2.77, land: { FR: 0, BL: 0, FL: 0.5, BR: 0.5 } }
} as const;

export type Leg = 'FL' | 'FR' | 'BL' | 'BR';
export type Gait = 'walk' | 'trot' | 'gallop';

/** Phase (fraction of the clip) at which the front-right hoof lands in each clip. */
export const CLIP_ZERO = { walk: 0.958, trot: 0, gallop: 0.792 } as const;

/** Bones per leg (three.js strips the dots: `FrontUpperLeg.L` → `FrontUpperLegL`). */
const LEG_BONES: Record<Leg, readonly string[]> = {
	FL: ['FrontShoulderL', 'FrontUpperLegL', 'FrontLowerLegL', 'IKFrontLegL', 'FFL', 'PoleTargetL'],
	FR: ['FrontShoulderR', 'FrontUpperLegR', 'FrontLowerLegR', 'IKFrontLegR', 'FFR', 'PoleTargetR'],
	BL: [
		'BackShoulderL',
		'BackLegL',
		'BackUpperLegL',
		'BackLowerLegL',
		'IKBackLegL',
		'FFBL',
		'PoleTargetBackL'
	],
	BR: [
		'BackShoulderR',
		'BackLegR',
		'BackUpperLegR',
		'BackLowerLegR',
		'IKBackLegR',
		'FFBR',
		'PoleTargetBackR'
	]
};

/** Landings in the Gallop clip (fraction of its own cycle), measured as above. */
const GALLOP_LAND: Record<Leg, number> = { FL: 0.992, FR: 0.792, BL: 0.558, BR: 0.4 };
/** Where the trot puts them: diagonal pairs together (FR + BL, FL + BR). */
const TROT_LAND: Record<Leg, number> = { FR: 0, BL: 0, FL: 0.5, BR: 0.5 };
/** The trot's back stays calmer than the gallop's: body motion amplitude kept. */
const TROT_BODY = 0.3;
const SAMPLES = 32;

const legOf = (track: KeyframeTrack): Leg | null => {
	const bone = track.name.split('.')[0];
	for (const leg of Object.keys(LEG_BONES) as Leg[]) if (LEG_BONES[leg].includes(bone)) return leg;
	return null;
};

/**
 * Resamples `track` over [0, duration) as `value(t) = track((warp(t / duration) mod 1) ·
 * duration)`, optionally pulled toward its mean by `keep` (1 = unchanged).
 */
function resample(
	track: KeyframeTrack,
	duration: number,
	warp: (u: number) => number,
	keep = 1
): KeyframeTrack {
	// Public at runtime, missing from the typings.
	const interpolant = (
		track as KeyframeTrack & { createInterpolant(): Interpolant }
	).createInterpolant();
	const size = track.getValueSize();
	const times = new Float32Array(SAMPLES + 1);
	const values = new Float32Array((SAMPLES + 1) * size);
	for (let i = 0; i <= SAMPLES; i++) {
		const u = warp(i / SAMPLES);
		const t = (((u % 1) + 1) % 1) * duration;
		times[i] = (i / SAMPLES) * duration;
		values.set(interpolant.evaluate(t) as Float32Array, i * size);
	}
	if (keep < 1) {
		const isQuat = track instanceof QuaternionKeyframeTrack;
		const mean = new Float32Array(size);
		if (isQuat) {
			// Sign-aligned sum, normalised: a fair mean for small swings.
			const q = new Quaternion(values[0], values[1], values[2], values[3]);
			const acc = new Quaternion(0, 0, 0, 0);
			for (let i = 0; i <= SAMPLES; i++) {
				const o = i * 4;
				const s = values[o] * q.x + values[o + 1] * q.y + values[o + 2] * q.z + values[o + 3] * q.w;
				const k = s < 0 ? -1 : 1;
				acc.x += values[o] * k;
				acc.y += values[o + 1] * k;
				acc.z += values[o + 2] * k;
				acc.w += values[o + 3] * k;
			}
			acc.normalize();
			const a = new Quaternion();
			for (let i = 0; i <= SAMPLES; i++) {
				const o = i * 4;
				a.set(values[o], values[o + 1], values[o + 2], values[o + 3]);
				a.copy(acc.clone().slerp(a, keep));
				values.set([a.x, a.y, a.z, a.w], o);
			}
			mean.set([acc.x, acc.y, acc.z, acc.w]);
		} else {
			for (let i = 0; i <= SAMPLES; i++)
				for (let c = 0; c < size; c++) mean[c] += values[i * size + c] / (SAMPLES + 1);
			for (let i = 0; i <= SAMPLES; i++)
				for (let c = 0; c < size; c++) {
					const o = i * size + c;
					values[o] = mean[c] + (values[o] - mean[c]) * keep;
				}
		}
	}
	const Track =
		track instanceof QuaternionKeyframeTrack ? QuaternionKeyframeTrack : VectorKeyframeTrack;
	return new Track(track.name, times, values);
}

/**
 * A two-beat trot from the Gallop clip (there is no trot clip): each leg keeps its gallop stroke
 * but is re-phased so the diagonal pairs land together, half a cycle apart; the body tracks run
 * at twice the rate (two bounces per stride) and at `TROT_BODY` amplitude. Same duration and
 * stance stroke as the gallop, so the same no-slip reference speed. Phase 0 = FR + BL landing.
 */
export function buildTrot(gallop: AnimationClip): AnimationClip {
	const d = gallop.duration;
	const zero = CLIP_ZERO.gallop;
	const tracks = gallop.tracks.map((track) => {
		const leg = legOf(track);
		if (leg) {
			const offset = GALLOP_LAND[leg] - TROT_LAND[leg];
			return resample(track, d, (u) => u + offset);
		}
		// Body: two of the gallop's body cycles per trot stride, calmer.
		return resample(track, d, (u) => 2 * u + zero, TROT_BODY);
	});
	return new AnimationClip('Trot', d, tracks);
}
