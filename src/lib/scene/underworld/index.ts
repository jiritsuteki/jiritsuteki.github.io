import {
	Mesh,
	PerspectiveCamera,
	Scene,
	Vector3,
	type BufferGeometry,
	type Texture,
	type WebGLRenderer
} from 'three';
import { createAsciiPass, type AsciiPass } from '../ascii/ascii-pass';
import { displayColor } from '../color';
import { VALLEY_FOG } from '../timing';
import type { PointerState, SceneLayer } from '../types';
import { createFollowCamera, FOLLOW_DISTANCE, zoomFraction } from './follow-camera';
import { createForest, edgeMist } from './forest';
import { createGate } from './gate';
import { createGrass } from './grass';
import { createHorseController, type HorseController } from './horse/controller';
import { loadHorse, type Horse } from './horse/horse';
import { createStructures } from './houses';
import {
	createValleyUniforms,
	FOG_DENSITY,
	GLYPH_FRAGMENT,
	LIT_ATTRIBUTES,
	LIT_FRAGMENT,
	LIT_VERTEX,
	lightSlots,
	merge,
	REFLECT_LAYER,
	valleyMaterial,
	WARM_FRAGMENT,
	type ValleyPart,
	type ValleyUniforms
} from './materials';
import { bakeNavGrid, clampTarget, nearestWalkable, raycastGround } from './nav-grid';
import { createRippleUniforms, createRipples, type Ripples } from './ripples';
import { createLedgeStrands, createRockGeometries } from './rocks';
import { createSeal, type Seal } from './seal';
import { createSkyGlow } from './sky';
import { createSurfaceLink } from './surface-link';
import { createTargetMarker, type TargetMarker } from './target-marker';
import { createTerrainTiles, heightAt, setNavGrid } from './terrain';
import { createTrees } from './trees';
import { createWater } from './water';
import { createWorldInput, type WorldInput } from './world-input';
import { GATE, SOFT_BLOCKS } from './world-map';

/**
 * Underworld layer: the procedural waterfall valley drawn through the ASCII pass.
 * Lazy chunk (`import('./underworld')`).
 *
 * Transition (p: 0 resting, 1 flat VALLEY_FOG): the camera is lifted into the fog by p², the
 * fog thickens and the ASCII cells grow toward 16 px; at p = 1 the pass paints exactly the fog
 * colour. 'in' runs p 1 → 0 (descends out of the fog, ease-out), 'out' runs p 0 → 1.
 *
 * Phase 3A: the valley is a ~25–35 s trot across (baked nav grid, creek, forest, stops); after
 * the landing the horse materialises and keys / taps move it, the follow camera taking over
 * from the landing diorama on the first input. The wheel zooms (snap-input → `zoom`).
 *
 * Phase 3B: a soft focus fog around the horse (`uFogFocus`), the project village, the Sealed
 * Gate with its glyph seal (`gateProximity` 0..1 brightens and speeds it), guiding wisps.
 *
 * Per frame (resting, desktop, Phase 2.5 figures; Phase 3A adds the forest chunks, terrain
 * tiles, site meshes and the horse; 3B the village, the gate and the seal and merges the
 * waystones into one site): ~7 draws of the REFLECT_LAYER meshes into the half-size reflection RT, ~11 scene draws into sceneRT (terrain, rocks+huts, warm lights, trees,
 * sky glow, fall curtains, fall particles, water surface, mist+halos, instanced grass, grass
 * sparkles), then the cell and pixel triangles. Low tier: no reflection pass.
 */

type AsciiMode = 'ascii' | 'off';

/** Dev-only comparison switch: `?ascii=off` draws the raw scene without the ASCII pass. */
function asciiMode(): AsciiMode {
	if (!import.meta.env.DEV) return 'ascii';
	return new URLSearchParams(window.location.search).get('ascii') === 'off' ? 'off' : 'ascii';
}

const lowTierFor = (width: number) => window.matchMedia('(pointer: coarse)').matches || width < 768;

/**
 * Framing presets (Phase 2.5): ~32° pitch looking at the waterfall wall. Landscape frames
 * grass slope (bottom ~28 %), water clearing (~20 %), rock wall + fall (~50 %), sky gap on top;
 * portrait is the reference's own framing (narrower, taller FOV, a little further back so both
 * huts stay in frame). Between the two aspects the pose is interpolated.
 */
interface Framing {
	eye: Vector3;
	pitch: number;
	fov: number;
}
const LANDSCAPE: Framing = { eye: new Vector3(0, 9, 10.5), pitch: 31, fov: 38 };
const PORTRAIT: Framing = { eye: new Vector3(0.5, 11.5, 13.5), pitch: 33, fov: 60 };
/** Where the camera starts inside the fog at p = 1 (added to the rest pose). */
const LIFT = new Vector3(0, 7, 2.5);

interface Valley {
	scene: Scene;
	uniforms: ValleyUniforms;
	ripples: Ripples;
	marker: TargetMarker;
	seal: Seal;
	/** Keeps the nearest lanterns / windows in the shader slots (focus xz). */
	lights(x: number, z: number): void;
	/** Per-frame hooks of the parts (planar reflection), before the scene goes to sceneRT. */
	beforeRender(renderer: WebGLRenderer, camera: PerspectiveCamera): void;
	dispose(): void;
}

/** Lets the browser paint between the heavy build steps (no long task during the preload). */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function createValley(lowTier: boolean, atlas: Texture | null): Promise<Valley> {
	const scene = new Scene();
	scene.background = displayColor(VALLEY_FOG);
	// Baked in slices first: heightAt / walkable read it from here on.
	const grid = await bakeNavGrid(breathe);
	setNavGrid(grid);
	const structures = createStructures();
	const uniforms = createValleyUniforms(structures.lanterns, structures.windows);
	const lights = lightSlots(uniforms, structures.lanterns, structures.windows);
	const lit = valleyMaterial(uniforms, { vertexShader: LIT_VERTEX, fragmentShader: LIT_FRAGMENT });
	const warm = valleyMaterial(uniforms, {
		vertexShader: LIT_VERTEX,
		fragmentShader: WARM_FRAGMENT
	});
	const glyph = valleyMaterial(uniforms, {
		vertexShader: LIT_VERTEX,
		fragmentShader: GLYPH_FRAGMENT
	});
	const solid: Mesh[] = createTerrainTiles(grid, lowTier).map((g) => new Mesh(g, lit));
	await breathe();
	const rocks = createRockGeometries(lowTier);
	const group = (geometries: BufferGeometry[], material: typeof lit) =>
		geometries.length ? [new Mesh(merge(geometries, LIT_ATTRIBUTES), material)] : [];
	for (const site of structures.sites) {
		solid.push(
			...group(site.key === 'heart' ? [...rocks, ...site.lit] : site.lit, lit),
			...group(site.warm, warm),
			...group(site.glyph, glyph)
		);
	}
	for (const mesh of solid) mesh.layers.enable(REFLECT_LAYER);
	await breathe();
	// The Sealed Gate (one lit draw) and its seal (one quad), kept out of the reflection.
	const gate = createGate();
	solid.push(...group(gate.lit, lit));
	const seal = createSeal(uniforms, atlas, {
		centre: gate.seal.centre,
		radius: gate.seal.radius,
		orientation: 'vertical',
		angle: GATE.angle,
		rings: lowTier ? 2 : 3
	});
	await breathe();
	const trees = createTrees(uniforms, lowTier, [createLedgeStrands(lowTier)]);
	const skyGlow = createSkyGlow(uniforms);
	const forest = createForest(uniforms, lowTier);
	await breathe();
	const grass = createGrass(uniforms, lowTier, grid);
	await breathe();
	const rippleUniforms = createRippleUniforms();
	const ripples = createRipples(uniforms, rippleUniforms);
	const marker = createTargetMarker(uniforms);
	const parts: ValleyPart[] = [
		{ meshes: [...solid, trees, skyGlow] },
		forest,
		createWater(uniforms, {
			lowTier,
			halos: structures.halos,
			mist: edgeMist(lowTier),
			grid,
			ripples: rippleUniforms
		}),
		grass,
		createSurfaceLink(uniforms, lowTier, grid),
		ripples,
		marker,
		seal
	];
	const drawables = parts.flatMap((part) => part.meshes);
	scene.add(...drawables);

	return {
		scene,
		uniforms,
		ripples,
		marker,
		seal,
		lights,
		beforeRender(renderer, camera) {
			for (const part of parts) part.beforeRender?.(renderer, camera);
		},
		dispose() {
			scene.clear();
			const materials = new Set<{ dispose(): void }>();
			for (const drawable of drawables) {
				drawable.geometry.dispose();
				materials.add(drawable.material as { dispose(): void });
				// Instanced meshes own their instance buffers.
				if ('isInstancedMesh' in drawable) (drawable as unknown as { dispose(): void }).dispose();
			}
			for (const material of materials) material.dispose();
			for (const part of parts) part.dispose?.();
			setNavGrid(null);
		}
	};
}

/** Filled each frame only when a test installs `window.__underworldProbe` (no other use). */
export interface UnderworldProbe {
	ready?: boolean;
	input?: boolean;
	x?: number;
	z?: number;
	/** Hoof landings counted since the horse appeared (footfall hook). */
	steps?: number;
}

export function createUnderworldLayer(): SceneLayer & { readonly gateProximity: number } {
	const mode = asciiMode();
	const camera = new PerspectiveCamera(LANDSCAPE.fov, 1, 0.1, 120);
	const right = new Vector3();
	const up = new Vector3();
	const offset = new Vector3();
	const restEye = new Vector3();
	const restTarget = new Vector3();
	const eye = new Vector3();
	const look = new Vector3();
	const followEye = new Vector3();
	const followLook = new Vector3();
	const ray = new Vector3();
	const parallax = { x: 0, y: 0 };
	const follow = createFollowCamera();
	const keys = { x: 0, z: 0, gallop: false };
	let valley: Valley | null = null;
	let pass: AsciiPass | null = null;
	let canvas: HTMLCanvasElement | null = null;
	let horse: Horse | null = null;
	let rider: HorseController | null = null;
	let input: WorldInput | null = null;
	let host: { wake(): void } | null = null;
	/** A tap made before the horse was ready: applied when it appears (FAZ3_PLAN §6.3). */
	let pending: { x: number; z: number } | null = null;
	let horseRequested = false;
	/** GLB fetch + parse, started at the idle preload (no GPU work); placed at the landing. */
	let horseLoad: Promise<Horse> | null = null;
	/** Set on the first ready frame: keys held while the horse appeared engage the camera then. */
	let horseArmed = false;
	let inputEnabled = false;
	let reduced = false;
	let disposed = false;
	let time = 0;
	/** Keeps running under reduced motion (ripple and marker ages), unlike `time`. */
	let clock = 0;
	let p = 0;
	/** 0 far from the Sealed Gate … 1 at its stopping line (seal glow; Phase 3C prompt). */
	let gateProximity = 0;

	/**
	 * Rest pose for the current aspect (landscape ↔ portrait preset, interpolated) and its
	 * right/up vectors (the camera translates along them, never rotates).
	 */
	function restBasis() {
		const t = Math.min(1, Math.max(0, (1.25 - camera.aspect) / (1.25 - 0.55)));
		const k = t * t * (3 - 2 * t);
		restEye.lerpVectors(LANDSCAPE.eye, PORTRAIT.eye, k);
		const pitch = (((1 - k) * LANDSCAPE.pitch + k * PORTRAIT.pitch) * Math.PI) / 180;
		camera.fov = (1 - k) * LANDSCAPE.fov + k * PORTRAIT.fov;
		camera.updateProjectionMatrix();
		restTarget.set(0, -Math.sin(pitch), -Math.cos(pitch)).multiplyScalar(16).add(restEye);
		camera.position.copy(restEye);
		camera.lookAt(restTarget);
		camera.updateMatrixWorld();
		right.setFromMatrixColumn(camera.matrixWorld, 0);
		up.setFromMatrixColumn(camera.matrixWorld, 1);
	}

	function placeCamera() {
		const k = p * p;
		const b = follow.blend;
		// Diorama: smooth breath + parallax (Phase 2.5), fading out as the follow view takes
		// over; the wheel dollies it along the view before the hand-over.
		const calm = reduced ? 0 : 1 - b;
		const breathX = calm * (Math.sin(time * 0.21) * 0.14 + Math.sin(time * 0.067) * 0.08);
		const breathY = calm * Math.sin(time * 0.17 + 1.3) * 0.08;
		const sx = breathX + parallax.x * 0.45 * (1 - b);
		const sy = breathY + parallax.y * 0.25 * (1 - b);
		offset.copy(right).multiplyScalar(sx).addScaledVector(up, sy);
		look.copy(restTarget).add(offset);
		eye.copy(restEye).add(offset);
		ray.subVectors(restEye, restTarget).normalize();
		eye.addScaledVector(ray, (follow.distance - FOLLOW_DISTANCE) * 0.6);
		if (b > 0) {
			follow.pose(followEye, followLook);
			eye.lerp(followEye, b);
			look.lerp(followLook, b);
		}
		if (valley) {
			// Focus fog and lantern slots follow the look-at point (the horse once followed).
			valley.uniforms.uFogFocus.value.set(look.x, look.z);
			// Zoomed out, the fog closes in and the grass fades sooner (no patch edge in view).
			valley.uniforms.uZoom.value = zoomFraction(follow.distance);
			valley.lights(look.x, look.z);
		}
		eye.addScaledVector(LIFT, k);
		look.addScaledVector(LIFT, k);
		camera.position.copy(eye);
		camera.lookAt(look);
		pass?.setCellScale(follow.distance / FOLLOW_DISTANCE);
		if (valley) valley.uniforms.uFogDensity.value = FOG_DENSITY * (1 + 3.5 * k);
	}

	const horseReady = () => horse !== null && horse.ready && rider !== null;

	function engage() {
		if (rider) follow.engage(rider.pose.x, rider.pose.y, rider.pose.z);
	}

	function sendTo(x: number, z: number) {
		if (!rider || !valley) return;
		const [cx, cz] = clampTarget(x, z);
		const spot = nearestWalkable(cx, cz, rider.pose.x, rider.pose.z, 0.45);
		if (!spot) return;
		rider.setTarget(spot[0], spot[1]);
		engage();
	}

	function onKeys(x: number, z: number, gallop: boolean) {
		keys.x = x;
		keys.z = z;
		keys.gallop = gallop;
		if (horseReady() && (x !== 0 || z !== 0)) engage();
		host?.wake();
	}

	function onTap(clientX: number, clientY: number) {
		if (!valley || p > 0) return;
		camera.updateMatrixWorld();
		ray
			.set((clientX / window.innerWidth) * 2 - 1, 1 - (clientY / window.innerHeight) * 2, 0.5)
			.unproject(camera)
			.sub(camera.position)
			.normalize();
		const { x, y, z } = camera.position;
		const hit = raycastGround(x, y, z, ray.x, ray.y, ray.z);
		if (!hit) return;
		valley.marker.show(hit.x, heightAt(hit.x, hit.z), hit.z);
		if (horseReady()) sendTo(hit.x, hit.z);
		else pending = { x: hit.x, z: hit.z };
		host?.wake();
	}

	/** Network + parse only; the materials compile when the horse is first drawn. */
	function fetchHorse(): Promise<Horse> | null {
		if (!horseLoad && valley) {
			horseLoad = loadHorse(valley.uniforms);
			// Handled where it is used; this only silences an early, not yet awaited rejection.
			horseLoad.catch(() => {});
		}
		return horseLoad;
	}

	/** The horse arrives once the landing has settled, never during the dive. */
	function requestHorse() {
		if (horseRequested || !valley) return;
		const load = fetchHorse();
		if (!load) return;
		horseRequested = true;
		load
			.then((loaded) => {
				if (disposed || !valley) {
					loaded.dispose();
					return;
				}
				horse = loaded;
				const probe = (window as Window & { __underworldProbe?: UnderworldProbe })
					.__underworldProbe;
				if (probe) {
					probe.steps = 0;
					loaded.onFootfall(() => (probe.steps = (probe.steps ?? 0) + 1));
				}
				rider = createHorseController();
				valley.scene.add(loaded.root);
				host?.wake();
			})
			.catch((error: unknown) => {
				// The valley stays explorable by eye; nothing else depends on the horse.
				console.warn('[underworld] horse failed to load', error);
			});
	}

	function onRestored() {
		pass?.restore();
	}

	return {
		get gateProximity() {
			return gateProximity;
		},
		async init(renderer: WebGLRenderer) {
			const lowTier = lowTierFor(window.innerWidth);
			const ascii = mode === 'off' ? null : await createAsciiPass({ lowTier });
			if (disposed) {
				ascii?.dispose();
				return;
			}
			const built = await createValley(lowTier, ascii?.atlas.texture ?? null);
			if (disposed) {
				built.dispose();
				ascii?.dispose();
				return;
			}
			pass = ascii;
			valley = built;
			canvas = renderer.domElement;
			canvas.addEventListener('webglcontextrestored', onRestored);
			input = createWorldInput({ onKeys, onTap });
			input.setEnabled(inputEnabled);
			pass?.setTransition(p);
			restBasis();
			placeCamera();
			// Compile while the Surface is still showing (idle preload), not at the fog swap.
			try {
				if (pass) await pass.compile(renderer, valley.scene, camera);
				else await renderer.compileAsync(valley.scene, camera);
				// three.js deletes a program's shader objects only on its first use; a precompiled
				// program never drawn (far props) would keep both until the context dies. Take that
				// first use now (uniform/attribute lookup, no draw).
				for (const program of renderer.info.programs ?? []) program.getUniforms();
			} catch {
				// Not fatal: programs then compile on the first frame as before.
			}
			// Still on the Surface (idle preload): fetch the horse now so the landing does not wait.
			if (!disposed) fetchHorse();
		},
		resize(width, height, dpr) {
			camera.aspect = width / Math.max(1, height);
			pass?.resize(width, height, dpr, lowTierFor(width));
			restBasis();
			placeCamera();
		},
		update(_now, dt, pointer: PointerState) {
			if (!reduced) time += dt;
			clock += dt;
			const aim = reduced || !pointer.active ? { x: 0, y: 0 } : pointer;
			const k = reduced ? 1 : 1 - Math.exp(-dt * 2);
			parallax.x += (aim.x - parallax.x) * k;
			parallax.y += (aim.y - parallax.y) * k;
			if (valley) {
				valley.uniforms.uTime.value = time;
				valley.uniforms.uWind.value = reduced ? 0 : 1;
				if (p === 0) requestHorse();
			}
			if (horse && rider && valley) {
				if (horse.ready) {
					if (!horseArmed) {
						horseArmed = true;
						// A key held since before the horse appeared sends no new key event.
						if (keys.x !== 0 || keys.z !== 0) engage();
					}
					if (pending) {
						sendTo(pending.x, pending.z);
						pending = null;
					}
					rider.setKeys(keys.x, keys.z, keys.gallop);
				}
				rider.update(dt, reduced);
				horse.update(dt, rider.pose, reduced);
				valley.ripples.update(dt, clock, rider.wading, reduced);
			}
			follow.update(dt, rider ? rider.pose : null, reduced);
			valley?.marker.update(dt, reduced);
			if (valley) {
				const gate = SOFT_BLOCKS[0];
				const d = rider ? Math.hypot(rider.pose.x - gate.x, rider.pose.z - gate.z) : Infinity;
				const t = Math.min(1, Math.max(0, (d - gate.stop) / (10 - gate.stop)));
				gateProximity = 1 - t * t * (3 - 2 * t);
				valley.seal.update(dt, gateProximity, reduced);
			}
			pass?.setTime(time);
			placeCamera();
			// Opt-in test probe (tests/horse-after-dive.spec.ts): only written when a test put it there.
			const probe = (window as Window & { __underworldProbe?: UnderworldProbe }).__underworldProbe;
			if (probe) {
				probe.ready = horseReady();
				probe.input = inputEnabled;
				probe.x = rider ? rider.pose.x : NaN;
				probe.z = rider ? rider.pose.z : NaN;
			}
		},
		render(renderer: WebGLRenderer) {
			if (!valley) return;
			if (pass) {
				if (p < 1) valley.beforeRender(renderer, camera);
				pass.render(renderer, valley.scene, camera);
				return;
			}
			valley.beforeRender(renderer, camera);
			const previous = renderer.getRenderTarget();
			renderer.setRenderTarget(null);
			renderer.render(valley.scene, camera);
			renderer.setRenderTarget(previous);
		},
		setTransition(next) {
			p = Math.min(1, Math.max(0, next));
			pass?.setTransition(p);
			placeCamera();
		},
		setReducedMotion(value) {
			reduced = value;
			if (value) {
				parallax.x = 0;
				parallax.y = 0;
			}
			placeCamera();
		},
		bindHost(next) {
			host = next;
		},
		busy() {
			if (!valley) return false;
			const moving =
				rider !== null &&
				(rider.pose.speed > 0 || rider.target !== null || keys.x !== 0 || keys.z !== 0);
			const settling = follow.engaged && follow.blend < 1;
			return (
				moving ||
				settling ||
				valley.marker.active ||
				(horse !== null && !horse.ready) ||
				Math.abs(follow.distance - follow.goal) > 0.01
			);
		},
		setInputEnabled(enabled) {
			inputEnabled = enabled;
			input?.setEnabled(enabled);
		},
		zoom(deltaPx) {
			follow.zoom(deltaPx);
		},
		dispose() {
			disposed = true;
			input?.dispose();
			input = null;
			canvas?.removeEventListener('webglcontextrestored', onRestored);
			canvas = null;
			horse?.dispose();
			// Fetched at the preload but never placed: its own .then() above never ran.
			if (!horseRequested)
				horseLoad?.then(
					(h) => h.dispose(),
					() => {}
				);
			horse = null;
			rider = null;
			valley?.dispose();
			valley = null;
			pass?.dispose();
			pass = null;
		}
	};
}
