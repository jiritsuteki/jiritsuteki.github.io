import { Mesh, PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three';
import { createAsciiPass, type AsciiPass } from '../ascii/ascii-pass';
import { displayColor } from '../color';
import { VALLEY_FOG } from '../timing';
import type { PointerState, SceneLayer } from '../types';
import { createGrass } from './grass';
import { createHuts } from './huts';
import {
	createValleyUniforms,
	FOG_DENSITY,
	LIT_ATTRIBUTES,
	LIT_FRAGMENT,
	LIT_VERTEX,
	merge,
	REFLECT_LAYER,
	valleyMaterial,
	WARM_FRAGMENT,
	type ValleyPart,
	type ValleyUniforms
} from './materials';
import { createLedgeStrands, createRockGeometries } from './rocks';
import { createSkyGlow } from './sky';
import { createTerrainGeometry } from './terrain';
import { createTrees } from './trees';
import { createWater } from './water';

/**
 * Underworld layer: the procedural waterfall valley drawn through the ASCII pass.
 * Lazy chunk (`import('./underworld')`).
 *
 * Transition (p: 0 resting, 1 flat VALLEY_FOG): the camera is lifted into the fog by p², the
 * fog thickens and the ASCII cells grow toward 16 px; at p = 1 the pass paints exactly the fog
 * colour. 'in' runs p 1 → 0 (descends out of the fog, ease-out), 'out' runs p 0 → 1.
 *
 * Per frame (resting, desktop, Phase 2.5): ~7 draws of the REFLECT_LAYER meshes into the
 * half-size reflection RT, ~11 scene draws into sceneRT (terrain, rocks+huts, warm lights, trees,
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
	/** Per-frame hooks of the parts (planar reflection), before the scene goes to sceneRT. */
	beforeRender(renderer: WebGLRenderer, camera: PerspectiveCamera): void;
	dispose(): void;
}

/** Lets the browser paint between the heavy build steps (no long task during the preload). */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function createValley(lowTier: boolean): Promise<Valley> {
	const scene = new Scene();
	scene.background = displayColor(VALLEY_FOG);
	const huts = createHuts();
	const uniforms = createValleyUniforms(huts.lanterns, huts.windows);
	const lit = valleyMaterial(uniforms, { vertexShader: LIT_VERTEX, fragmentShader: LIT_FRAGMENT });
	const warm = valleyMaterial(uniforms, {
		vertexShader: LIT_VERTEX,
		fragmentShader: WARM_FRAGMENT
	});
	const terrain = new Mesh(createTerrainGeometry(lowTier), lit);
	await breathe();
	const rocks = [...createRockGeometries(lowTier), ...huts.lit];
	const solids = new Mesh(merge(rocks, LIT_ATTRIBUTES), lit);
	const lights = new Mesh(merge(huts.warm, LIT_ATTRIBUTES), warm);
	await breathe();
	const trees = createTrees(uniforms, lowTier, [createLedgeStrands(lowTier)]);
	const skyGlow = createSkyGlow(uniforms);
	for (const mesh of [terrain, solids, lights]) mesh.layers.enable(REFLECT_LAYER);
	await breathe();
	const { grass, sparks } = createGrass(uniforms, lowTier);
	await breathe();
	const parts: ValleyPart[] = [
		{ meshes: [terrain, solids, lights, trees, skyGlow] },
		createWater(uniforms, { lowTier, halos: huts.halos }),
		{ meshes: [grass, sparks] }
	];
	const drawables = parts.flatMap((part) => part.meshes);
	scene.add(...drawables);

	return {
		scene,
		uniforms,
		beforeRender(renderer, camera) {
			for (const part of parts) part.beforeRender?.(renderer, camera);
		},
		dispose() {
			scene.clear();
			const materials = new Set<{ dispose(): void }>();
			for (const drawable of drawables) {
				drawable.geometry.dispose();
				materials.add(drawable.material as { dispose(): void });
			}
			for (const material of materials) material.dispose();
			for (const part of parts) part.dispose?.();
		}
	};
}

export function createUnderworldLayer(): SceneLayer {
	const mode = asciiMode();
	const camera = new PerspectiveCamera(LANDSCAPE.fov, 1, 0.1, 120);
	const right = new Vector3();
	const up = new Vector3();
	const offset = new Vector3();
	const restEye = new Vector3();
	const restTarget = new Vector3();
	const parallax = { x: 0, y: 0 };
	let valley: Valley | null = null;
	let pass: AsciiPass | null = null;
	let canvas: HTMLCanvasElement | null = null;
	let reduced = false;
	let disposed = false;
	let time = 0;
	let p = 0;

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
		// Smooth breath + parallax (Phase 2.5: no cell snapping; vegetation and water are drawn
		// at full resolution, only rock cells carry glyphs and they may glide).
		const breathX = reduced ? 0 : Math.sin(time * 0.21) * 0.14 + Math.sin(time * 0.067) * 0.08;
		const breathY = reduced ? 0 : Math.sin(time * 0.17 + 1.3) * 0.08;
		const sx = breathX + parallax.x * 0.45;
		const sy = breathY + parallax.y * 0.25;
		offset.copy(right).multiplyScalar(sx).addScaledVector(up, sy).addScaledVector(LIFT, k);
		camera.position.copy(restEye).add(offset);
		camera.lookAt(offset.add(restTarget));
		if (valley) valley.uniforms.uFogDensity.value = FOG_DENSITY * (1 + 3.5 * k);
	}

	function onRestored() {
		pass?.restore();
	}

	return {
		async init(renderer: WebGLRenderer) {
			const lowTier = lowTierFor(window.innerWidth);
			const ascii = mode === 'off' ? null : await createAsciiPass({ lowTier });
			if (disposed) {
				ascii?.dispose();
				return;
			}
			const built = await createValley(lowTier);
			if (disposed) {
				built.dispose();
				ascii?.dispose();
				return;
			}
			pass = ascii;
			valley = built;
			canvas = renderer.domElement;
			canvas.addEventListener('webglcontextrestored', onRestored);
			pass?.setTransition(p);
			restBasis();
			placeCamera();
			// Compile while the Surface is still showing (idle preload), not at the fog swap.
			try {
				if (pass) await pass.compile(renderer, valley.scene, camera);
				else await renderer.compileAsync(valley.scene, camera);
			} catch {
				// Not fatal: programs then compile on the first frame as before.
			}
		},
		resize(width, height, dpr) {
			camera.aspect = width / Math.max(1, height);
			pass?.resize(width, height, dpr, lowTierFor(width));
			restBasis();
			placeCamera();
		},
		update(_now, dt, input: PointerState) {
			if (!reduced) time += dt;
			const aim = reduced || !input.active ? { x: 0, y: 0 } : input;
			const k = reduced ? 1 : 1 - Math.exp(-dt * 2);
			parallax.x += (aim.x - parallax.x) * k;
			parallax.y += (aim.y - parallax.y) * k;
			if (valley) {
				valley.uniforms.uTime.value = time;
				valley.uniforms.uWind.value = reduced ? 0 : 1;
			}
			pass?.setTime(time);
			placeCamera();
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
		dispose() {
			disposed = true;
			canvas?.removeEventListener('webglcontextrestored', onRestored);
			canvas = null;
			valley?.dispose();
			valley = null;
			pass?.dispose();
			pass = null;
		}
	};
}
