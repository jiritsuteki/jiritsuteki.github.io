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
	LIT_FRAGMENT,
	LIT_VERTEX,
	merge,
	valleyMaterial,
	WARM_FRAGMENT,
	type ValleyUniforms
} from './materials';
import { createRockGeometries } from './rocks';
import { createTerrainGeometry } from './terrain';
import { createWater } from './water';

/**
 * Underworld layer: the procedural waterfall valley drawn through the ASCII pass.
 * Lazy chunk (`import('./underworld')`).
 *
 * Transition (p: 0 resting, 1 flat VALLEY_FOG): the camera is lifted into the fog by p², the
 * fog thickens and the ASCII cells grow toward 16 px; at p = 1 the pass paints exactly the fog
 * colour. 'in' runs p 1 → 0 (descends out of the fog, ease-out), 'out' runs p 0 → 1.
 *
 * Per frame (resting): 8 scene draws into sceneRT (terrain, rocks+huts, warm lights, waterfall,
 * pool, grass, mist+halos, sparkle points), then the cell and pixel triangles. No instancing.
 */

type AsciiMode = 'ascii' | 'off';

/** Dev-only comparison switch: `?ascii=off` draws the raw scene without the ASCII pass. */
function asciiMode(): AsciiMode {
	if (!import.meta.env.DEV) return 'ascii';
	return new URLSearchParams(window.location.search).get('ascii') === 'off' ? 'off' : 'ascii';
}

const lowTierFor = (width: number) => window.matchMedia('(pointer: coarse)').matches || width < 768;

const REST_EYE = new Vector3(0, 13.4, 10.6);
const REST_TARGET = new Vector3(0, 0.2, -3.8);
/** Where the camera starts inside the fog at p = 1 (added to the rest pose). */
const LIFT = new Vector3(0, 7, 2.5);

interface Valley {
	scene: Scene;
	uniforms: ValleyUniforms;
	dispose(): void;
}

function createValley(lowTier: boolean): Valley {
	const scene = new Scene();
	scene.background = displayColor(VALLEY_FOG);
	const huts = createHuts();
	const uniforms = createValleyUniforms(huts.lanterns);
	const lit = valleyMaterial(uniforms, { vertexShader: LIT_VERTEX, fragmentShader: LIT_FRAGMENT });
	const warm = valleyMaterial(uniforms, {
		vertexShader: LIT_VERTEX,
		fragmentShader: WARM_FRAGMENT
	});
	const terrain = new Mesh(createTerrainGeometry(lowTier), lit);
	const solids = new Mesh(merge([...createRockGeometries(lowTier), ...huts.lit]), lit);
	const lights = new Mesh(merge(huts.warm), warm);
	const water = createWater(uniforms, { lowTier, halos: huts.halos });
	const { grass, sparks } = createGrass(uniforms, lowTier);
	const drawables = [terrain, solids, lights, ...water, grass, sparks];
	scene.add(...drawables);

	return {
		scene,
		uniforms,
		dispose() {
			scene.clear();
			const materials = new Set<{ dispose(): void }>();
			for (const drawable of drawables) {
				drawable.geometry.dispose();
				materials.add(drawable.material as { dispose(): void });
			}
			for (const material of materials) material.dispose();
		}
	};
}

export function createUnderworldLayer(): SceneLayer {
	const mode = asciiMode();
	const camera = new PerspectiveCamera(40, 1, 0.1, 120);
	const right = new Vector3();
	const up = new Vector3();
	const offset = new Vector3();
	const parallax = { x: 0, y: 0 };
	let valley: Valley | null = null;
	let pass: AsciiPass | null = null;
	let canvas: HTMLCanvasElement | null = null;
	let reduced = false;
	let disposed = false;
	let time = 0;
	let p = 0;

	/** Rest orientation's right/up vectors (the camera translates along them, never rotates). */
	function restBasis() {
		camera.position.copy(REST_EYE);
		camera.lookAt(REST_TARGET);
		camera.updateMatrixWorld();
		right.setFromMatrixColumn(camera.matrixWorld, 0);
		up.setFromMatrixColumn(camera.matrixWorld, 1);
	}

	function placeCamera() {
		const k = p * p;
		// Breath + parallax, snapped to whole cells at the focus distance so the glyph grid
		// does not crawl over still ground (an orthographic-like shift of exactly n cells).
		const breathX = reduced ? 0 : Math.sin(time * 0.21) * 0.16 + Math.sin(time * 0.067) * 0.1;
		const breathY = reduced ? 0 : Math.sin(time * 0.17 + 1.3) * 0.1;
		let sx = breathX + parallax.x * 0.55;
		let sy = breathY + parallax.y * 0.3;
		if (pass && p === 0) {
			const distance = REST_EYE.distanceTo(REST_TARGET);
			const fov = (camera.fov * Math.PI) / 180;
			const cellWorld = (pass.cellPx / pass.heightPx) * 2 * distance * Math.tan(fov / 2);
			sx = Math.round(sx / cellWorld) * cellWorld;
			sy = Math.round(sy / cellWorld) * cellWorld;
		}
		offset.copy(right).multiplyScalar(sx).addScaledVector(up, sy).addScaledVector(LIFT, k);
		camera.position.copy(REST_EYE).add(offset);
		camera.lookAt(offset.add(REST_TARGET));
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
			pass = ascii;
			valley = createValley(lowTier);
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
			camera.fov = camera.aspect < 0.8 ? 58 : 40;
			camera.updateProjectionMatrix();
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
				pass.render(renderer, valley.scene, camera);
				return;
			}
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
