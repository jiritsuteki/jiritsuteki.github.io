import { asset } from '$app/paths';
import {
	AnimationMixer,
	Box3,
	Group,
	Quaternion,
	Vector3,
	type AnimationAction,
	type AnimationClip,
	type Material,
	type Object3D,
	type SkinnedMesh
} from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { displayColor } from '../../color';
import { REFLECT_LAYER, valleyMaterial, type ValleyUniforms } from '../materials';
import { FIGURE_FRAGMENT_BODY } from './figure';
import { buildTrot, CLIP_ZERO, MEASURED, MOTION, type Gait, type Leg } from './gait';
import { createRider, type Rider } from './rider';

/**
 * The white horse (Quaternius, CC0; see docs/licenses/quaternius-horse-CC0.txt): loaded after
 * the landing (never delays the dive), its flat materials replaced by one moonlit figure shader
 * (class figure: the ASCII pass keeps the lit side crisp white and gives the shadow side fine
 * grey glyphs). It materialises out of glyphs (`uReveal` 0 → 1: dithered coverage, darkened so
 * the figure rule draws it as glyphs first).
 *
 * Adım 3 (motion): Walk, a synthesized two-beat Trot and Gallop are weighted by ground speed and
 * driven by one shared stride phase, advanced at speed / stride length, so the stance hooves do
 * not slide and the footfalls stay aligned through a cross-fade (`MEASURED` in ./gait.ts). The
 * body banks into turns, the neck and head lead them, and standing still brings idle variations
 * (head toss, tail swish, weight shift, the odd graze). Each hoof landing is an event
 * (`onFootfall`) for the sound phase. Tunables: `MOTION` in ./gait.ts.
 */

/** Horse height in world units (layout scale: the water is knee-deep). */
const HEIGHT = 1.25;
const REVEAL_SECONDS = 1.2;
const GAITS = ['walk', 'trot', 'gallop'] as const;
const LEGS: readonly Leg[] = ['FL', 'FR', 'BL', 'BR'];
/** Bone over each hoof (its world x/z is close enough for a footfall's position). */
const HOOF_BONE: Record<Leg, string> = {
	FL: 'FrontLowerLegL',
	FR: 'FrontLowerLegR',
	BL: 'BackLowerLegL',
	BR: 'BackLowerLegR'
};
/** Share of the head lead per bone, root to tip. */
const NECK: readonly (readonly [string, number])[] = [
	['Neck1', 0.3],
	['Neck2', 0.25],
	['Neck3', 0.2],
	['Head', 0.25]
];

const ALBEDO: Record<string, string> = {
	Main: '#e6ecf3',
	Main_Light: '#f4f7fa',
	Hair: '#b9c3ce',
	Muzzle: '#7a828b',
	Hooves: '#25272b',
	Eye_Black: '#060708',
	Eye_White: '#c9ced5'
};

const VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	#include <skinbase_vertex>
	#include <begin_vertex>
	#include <beginnormal_vertex>
	#include <skinnormal_vertex>
	#include <skinning_vertex>
	vec4 world = modelMatrix * vec4(transformed, 1.0);
	vWorld = world.xyz;
	vNormal = normalize(mat3(modelMatrix) * objectNormal);
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uAlbedo;
uniform float uReveal;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	vec3 albedo = uAlbedo;
${FIGURE_FRAGMENT_BODY}
}
`;

export interface HorsePose {
	x: number;
	y: number;
	z: number;
	heading: number;
	/** Ground speed (u/s), always along the heading. */
	speed: number;
	/** Yaw rate (rad/s, + = turning toward +x, the horse's left). */
	turn: number;
	/** Rate of change of speed (u/s²; negative while braking). */
	accel: number;
	/** Goal heading minus heading (rad, wrapped; 0 with no input). */
	steer: number;
}

/** A hoof touching down (for nal sounds: the sound phase listens; nothing plays yet). */
export interface Footfall {
	leg: Leg;
	/** The gait with the most weight at the moment. */
	gait: Gait;
	x: number;
	z: number;
	/** Ground speed (u/s). */
	speed: number;
}

export interface Horse {
	readonly root: Group;
	readonly rider: Rider;
	/** True once fully materialised (controls may act). */
	readonly ready: boolean;
	update(dt: number, pose: HorsePose, reduced: boolean): void;
	/** Calls `listener` on every hoof landing; returns the unsubscribe. */
	onFootfall(listener: (step: Footfall) => void): () => void;
	dispose(): void;
}

/** Seconds until the next idle event, drawn from a [min, max] range. */
const draw = ([a, b]: readonly [number, number]) => a + Math.random() * (b - a);
/** A 0 → 1 → 0 envelope over `length` s (eased ends). */
const envelope = (t: number, length: number) =>
	t <= 0 || t >= length ? 0 : Math.sin((Math.PI * t) / length) ** 2;

const smooth = (a: number, b: number, x: number) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

export async function loadHorse(uniforms: ValleyUniforms): Promise<Horse> {
	const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
	const gltf = await loader.loadAsync(asset('/models/horse.glb'));
	const model = gltf.scene;
	const reveal = { value: 0 };
	const materials: Material[] = [];
	model.traverse((object: Object3D) => {
		const mesh = object as SkinnedMesh;
		if (!mesh.isMesh) return;
		const source = mesh.material as Material;
		const albedo = displayColor(ALBEDO[source.name] ?? ALBEDO.Main);
		source.dispose();
		const material = valleyMaterial(uniforms, {
			vertexShader: VERTEX,
			fragmentShader: FRAGMENT,
			uniforms: { uAlbedo: { value: albedo }, uReveal: reveal }
		});
		materials.push(material);
		mesh.material = material;
		mesh.frustumCulled = false;
		mesh.layers.enable(REFLECT_LAYER);
	});
	// Normalise the size (the export carries its own unit scale) and put the hooves at y = 0.
	model.updateMatrixWorld(true);
	const box = new Box3().setFromObject(model);
	const scale = HEIGHT / Math.max(1e-3, box.max.y - box.min.y);
	model.scale.multiplyScalar(scale);
	model.position.y = -box.min.y * scale;
	const root = new Group();
	root.add(model);

	root.rotation.order = 'YXZ'; // yaw, then bank about the horse's own forward axis

	const mixer = new AnimationMixer(model);
	const clip = (name: string) => gltf.animations.find((a) => a.name === name);
	const action = (c: AnimationClip | undefined, manual = false): AnimationAction | null => {
		if (!c) return null;
		const a = mixer.clipAction(c);
		a.enabled = true;
		a.setEffectiveWeight(0);
		// Stride clips are posed from the shared phase, not by the mixer's clock.
		if (manual) a.setEffectiveTimeScale(0);
		a.play();
		return a;
	};
	const idle = action(clip('Idle'));
	const eating = action(clip('Eating'));
	const gallopClip = clip('Gallop');
	const stride: Record<Gait, AnimationAction | null> = {
		walk: action(clip('Walk'), true),
		trot: action(gallopClip ? buildTrot(gallopClip) : undefined, true),
		gallop: action(gallopClip, true)
	};
	idle?.setEffectiveWeight(1);
	const weights = { idle: 1, eating: 0, walk: 0, trot: 0, gallop: 0 };
	/** Shared stride phase: 0 = front-right hoof landing, in every gait. */
	let phase = 0;

	// Bones turned on top of the clips; reset to their bind pose before the mixer runs, so a bone
	// no clip animates (Tail1) does not accumulate the turn frame after frame.
	const bone = (name: string) => model.getObjectByName(name) ?? null;
	const neck = NECK.map(([name, share]) => [bone(name), share] as const);
	const tail = bone('Tail1');
	const hooves = LEGS.map((leg) => [leg, bone(HOOF_BONE[leg])] as const);
	const tweaked = [...neck.map(([b]) => b), tail].filter((b): b is Object3D => b !== null);
	const base = tweaked.map((b) => b.quaternion.clone());
	const up = new Vector3();
	const side = new Vector3();
	const parentQ = new Quaternion();
	const turnQ = new Quaternion();
	const local = new Quaternion();
	const at = new Vector3();
	/** Turns `b` by `angle` about the world `axis` through its own pivot. */
	function turnBone(b: Object3D | null, axis: Vector3, angle: number) {
		if (!b?.parent || Math.abs(angle) < 1e-4) return;
		b.parent.getWorldQuaternion(parentQ);
		turnQ.setFromAxisAngle(axis, angle);
		local.copy(parentQ).invert().multiply(turnQ).multiply(parentQ);
		b.quaternion.premultiply(local);
		b.updateMatrixWorld(true);
	}

	// Smoothed body language.
	let bank = 0;
	let lead = 0;
	let brake = 0;
	let shift = 0;
	let shiftGoal = 0;
	// Idle variations: time into each (-1 = not running) and time until the next.
	const IDLE_LENGTH = { toss: 1.1, tail: 1.4 };
	let toss = -1;
	let swish = -1;
	let nextToss = draw(MOTION.idle.headToss);
	let nextSwish = draw(MOTION.idle.tail);
	let nextShift = draw(MOTION.idle.weightShift);
	let still = 0;
	let eatFor = 0;
	let nextEat: number = MOTION.idle.firstEat;

	const listeners = new Set<(step: Footfall) => void>();

	const rider = createRider(uniforms, reveal);
	rider.attach(root, model);
	let revealT = 0;

	return {
		root,
		rider,
		get ready() {
			return reveal.value >= 1;
		},
		onFootfall(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		update(dt, pose, reduced) {
			if (reveal.value < 1) {
				revealT += dt;
				reveal.value = reduced ? 1 : Math.min(1, revealT / REVEAL_SECONDS);
			}
			const s = pose.speed;
			const ease = (seconds: number) => (reduced ? 1 : 1 - Math.exp(-dt / seconds));

			// Body language: bank into the turn, neck and head lead it, lean back on the brakes.
			const bankGoal = reduced
				? 0
				: Math.max(-MOTION.bank.max, Math.min(MOTION.bank.max, -MOTION.bank.gain * s * pose.turn));
			bank += (bankGoal - bank) * ease(MOTION.bank.smooth);
			const { headLead } = MOTION;
			const leadGoal = reduced
				? 0
				: Math.max(
						-headLead.max,
						Math.min(headLead.max, pose.steer * headLead.steer + pose.turn * headLead.yaw)
					);
			lead += (leadGoal - lead) * ease(headLead.smooth);
			const brakeGoal = reduced ? 0 : Math.min(1, Math.max(0, -pose.accel / MOTION.rider.brake));
			brake += (brakeGoal - brake) * ease(0.15);

			root.position.set(pose.x, pose.y, pose.z);
			root.rotation.set(0, pose.heading, bank);

			// Standing still: the odd graze, head toss, tail swish and weight shift.
			const standing = s < 0.05 && !reduced;
			still = standing ? still + dt : 0;
			if (eating && eatFor <= 0 && still > nextEat) {
				eatFor = eating.getClip().duration;
				eating.time = 0;
				nextEat = draw(MOTION.idle.eat);
				still = 0;
			}
			if (eatFor > 0) eatFor = s > 0.05 ? 0 : eatFor - dt;
			const free = standing && eatFor <= 0;
			if (free && toss < 0 && (nextToss -= dt) <= 0) {
				toss = 0;
				nextToss = draw(MOTION.idle.headToss);
			}
			if (free && swish < 0 && (nextSwish -= dt) <= 0) {
				swish = 0;
				nextSwish = draw(MOTION.idle.tail);
			}
			if (free && (nextShift -= dt) <= 0) {
				shiftGoal = shiftGoal > 0 ? -1 : 1;
				nextShift = draw(MOTION.idle.weightShift);
			}
			if (!standing) shiftGoal = 0;
			shift += (shiftGoal - shift) * ease(0.9);
			if (toss >= 0 && (toss += dt) > IDLE_LENGTH.toss) toss = -1;
			if (swish >= 0 && (swish += dt) > IDLE_LENGTH.tail) swish = -1;
			if (reduced) toss = swish = -1;

			// Gait weights by speed, cross-faded over ~0.25 s.
			const move = smooth(MOTION.band.move[0], MOTION.band.move[1], s);
			const trot = smooth(MOTION.band.trot[0], MOTION.band.trot[1], s);
			const run = smooth(MOTION.band.gallop[0], MOTION.band.gallop[1], s);
			const goal = {
				eating: eatFor > 0.3 ? 1 - move : 0,
				idle: 0,
				walk: move * (1 - trot),
				trot: move * trot * (1 - run),
				gallop: move * trot * run
			};
			goal.idle = Math.max(0, 1 - move - goal.eating);
			const k = ease(0.09);
			for (const key of ['idle', 'eating', 'walk', 'trot', 'gallop'] as const) {
				weights[key] += (goal[key] - weights[key]) * k;
			}
			idle?.setEffectiveWeight(weights.idle);
			eating?.setEffectiveWeight(weights.eating);

			// One stride phase for every gait, advanced at speed / stride length: no hoof slide.
			let total = 0;
			let rate = 0;
			let leading: Gait = 'walk';
			for (const g of GAITS) {
				const a = stride[g];
				if (!a) continue;
				total += weights[g];
				rate += (weights[g] * s) / (MEASURED[g].ref * a.getClip().duration);
				if (weights[g] > weights[leading]) leading = g;
			}
			const before = phase;
			if (total > 1e-3) phase = (phase + (rate / total) * dt) % 1;
			for (const g of GAITS) {
				const a = stride[g];
				if (!a) continue;
				a.time = ((phase + CLIP_ZERO[g]) % 1) * a.getClip().duration;
				a.setEffectiveWeight(weights[g]);
			}

			for (let i = 0; i < tweaked.length; i++) tweaked[i].quaternion.copy(base[i]);
			model.rotation.z = shift * 0.025;
			mixer.update(dt);
			root.updateMatrixWorld(true);

			// Bone layers on top of the clips (world axes of the horse: up, and its left side).
			up.set(0, 1, 0).applyQuaternion(root.quaternion);
			side.set(1, 0, 0).applyQuaternion(root.quaternion);
			const tossT = toss >= 0 ? toss / IDLE_LENGTH.toss : 0;
			const tossEnv = toss >= 0 ? envelope(toss, IDLE_LENGTH.toss) : 0;
			const headYaw = lead + 0.16 * Math.sin(tossT * Math.PI * 5) * tossEnv - shift * 0.06;
			const headPitch = -0.16 * tossEnv;
			for (const [b, share] of neck) {
				turnBone(b, up, headYaw * share);
				turnBone(b, side, headPitch * share);
			}
			const swishEnv = swish >= 0 ? envelope(swish, IDLE_LENGTH.tail) : 0;
			const swishT = swish >= 0 ? swish / IDLE_LENGTH.tail : 0;
			const tailYaw =
				0.35 * Math.sin(swishT * Math.PI * 4) * swishEnv -
				(reduced ? 0 : Math.max(-0.25, Math.min(0.25, pose.turn * 0.1)));
			turnBone(tail, up, tailYaw);

			// Footfalls of the leading gait (once it carries the motion).
			if (listeners.size && total > 0.5 && phase !== before) {
				const land = MEASURED[leading].land;
				for (const [leg, hoof] of hooves) {
					const p = land[leg];
					const crossed = before < phase ? before < p && p <= phase : p > before || p <= phase;
					if (!crossed) continue;
					if (hoof) hoof.getWorldPosition(at);
					else at.set(pose.x, pose.y, pose.z);
					const step: Footfall = { leg, gait: leading, x: at.x, z: at.z, speed: s };
					for (const listener of listeners) listener(step);
				}
			}

			rider.update(Math.min(1, s / MOTION.speed.gallop), brake);
		},
		dispose() {
			mixer.stopAllAction();
			mixer.uncacheRoot(model);
			model.traverse((object: Object3D) => {
				const mesh = object as SkinnedMesh;
				if (mesh.isMesh) mesh.geometry.dispose();
				if (mesh.isSkinnedMesh) mesh.skeleton.dispose();
			});
			for (const m of materials) m.dispose();
			listeners.clear();
			rider.dispose();
			root.removeFromParent();
		}
	};
}
