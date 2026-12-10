import { asset } from '$app/paths';
import {
	AnimationMixer,
	Box3,
	Group,
	Vector3,
	type AnimationAction,
	type Material,
	type Object3D,
	type SkinnedMesh
} from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { displayColor } from '../../color';
import { REFLECT_LAYER, valleyMaterial, type ValleyUniforms } from '../materials';
import { FIGURE_FRAGMENT_BODY } from './figure';
import { createRider, type Rider } from './rider';

/**
 * The white horse (Quaternius, CC0; see docs/licenses/quaternius-horse-CC0.txt): loaded after
 * the landing (never delays the dive), its flat materials replaced by one moonlit figure shader
 * (class figure: the ASCII pass keeps the lit side crisp white and gives the shadow side fine
 * grey glyphs). Clips are blended by speed: Idle → Walk (×1 … ×2.3 "trot") → Gallop, plus an
 * occasional Eating while it stands. It materialises out of glyphs (`uReveal` 0 → 1: dithered
 * coverage, darkened so the figure rule draws it as glyphs first).
 */

/** Horse height in world units (layout scale: the water is knee-deep). */
const HEIGHT = 1.25;
/** Speeds (u/s) at which each clip's feet match the ground at time scale 1 (estimated). */
const WALK_REF = 1.25;
const GALLOP_REF = 6.5;
const REVEAL_SECONDS = 1.2;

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
	/** Ground speed (u/s). */
	speed: number;
}

export interface Horse {
	readonly root: Group;
	readonly rider: Rider;
	/** True once fully materialised (controls may act). */
	readonly ready: boolean;
	update(dt: number, pose: HorsePose, reduced: boolean): void;
	dispose(): void;
}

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

	const mixer = new AnimationMixer(model);
	const clip = (name: string) => gltf.animations.find((a) => a.name === name);
	const action = (name: string): AnimationAction | null => {
		const c = clip(name);
		if (!c) return null;
		const a = mixer.clipAction(c);
		a.enabled = true;
		a.setEffectiveWeight(0);
		a.play();
		return a;
	};
	const idle = action('Idle');
	const walk = action('Walk');
	const gallop = action('Gallop');
	const eating = action('Eating');
	idle?.setEffectiveWeight(1);
	const weights = { idle: 1, walk: 0, gallop: 0, eating: 0 };
	let still = 0;
	let eatFor = 0;
	let nextEat = 10;

	const saddle = model.getObjectByName('Torso2') ?? model;
	const rider = createRider(uniforms, reveal);
	const seat = new Vector3();
	root.add(rider.root);
	let revealT = 0;

	return {
		root,
		rider,
		get ready() {
			return reveal.value >= 1;
		},
		update(dt, pose, reduced) {
			if (reveal.value < 1) {
				revealT += dt;
				reveal.value = reduced ? 1 : Math.min(1, revealT / REVEAL_SECONDS);
			}
			root.position.set(pose.x, pose.y, pose.z);
			root.rotation.y = pose.heading;
			const s = pose.speed;
			const move = smooth(0.05, 0.5, s);
			const run = smooth(3.6, 5.6, s);
			// An occasional graze while standing still (not under reduced motion).
			if (s < 0.05 && !reduced) still += dt;
			else still = 0;
			if (eating && eatFor <= 0 && still > nextEat) {
				eatFor = eating.getClip().duration;
				eating.time = 0;
				nextEat = 12 + Math.random() * 8;
				still = 0;
			}
			if (eatFor > 0) eatFor = s > 0.05 ? 0 : eatFor - dt;
			const goal = {
				eating: eatFor > 0.3 ? 1 - move : 0,
				idle: 0,
				walk: move * (1 - run),
				gallop: move * run
			};
			goal.idle = Math.max(0, 1 - move - goal.eating);
			// ~0.25 s cross-fades: weights glide toward their goals.
			const k = reduced ? 1 : 1 - Math.exp(-dt / 0.09);
			for (const key of ['idle', 'walk', 'gallop', 'eating'] as const) {
				weights[key] += (goal[key] - weights[key]) * k;
			}
			idle?.setEffectiveWeight(weights.idle);
			eating?.setEffectiveWeight(weights.eating);
			walk?.setEffectiveWeight(weights.walk);
			gallop?.setEffectiveWeight(weights.gallop);
			// Clip speed follows ground speed so the hooves do not slide ("trot" = Walk sped up).
			walk?.setEffectiveTimeScale(Math.min(2.3, Math.max(0.55, s / WALK_REF)));
			gallop?.setEffectiveTimeScale(Math.min(1.3, Math.max(0.75, s / GALLOP_REF)));
			mixer.update(dt);
			root.updateMatrixWorld(true);
			root.worldToLocal(saddle.getWorldPosition(seat));
			rider.update(seat, Math.min(1, s / 6.8));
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
			rider.dispose();
			root.removeFromParent();
		}
	};
}
