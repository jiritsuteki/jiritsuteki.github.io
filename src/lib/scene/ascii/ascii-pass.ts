import {
	BufferGeometry,
	Camera,
	Float32BufferAttribute,
	LinearFilter,
	Mesh,
	NearestFilter,
	RGBAFormat,
	Scene,
	ShaderMaterial,
	UnsignedByteType,
	Vector2,
	Vector3,
	WebGLRenderTarget,
	type Object3D,
	type WebGLRenderer
} from 'three';
import { displayColor } from '../color';
import { ease, VALLEY_FOG } from '../timing';
import { CELL_FRAGMENT, PIXEL_FRAGMENT, POST_VERTEX, ROCK } from './ascii-shaders';
import { createGlyphAtlas, type GlyphAtlas } from './glyph-atlas';

/**
 * Own ASCII pass (no EffectComposer), selective by material class (Phase 2.5):
 *  1. the scene renders into `sceneRT` at (near) full resolution (class in alpha);
 *  2. a cell pass resolves every cell once (rock average + glyph code, overlay glyph for
 *     water / warm halo / sparkle) into a tiny `cellRT` sized to the cell grid (two texels per cell);
 *  3. a pixel pass draws one non-indexed 3-vertex triangle to the default framebuffer: each pixel
 *     reads its own sceneRT texel (class decides: rock → cell glyph, plant/sky/water → the fine
 *     pixel), the two cell texels, the atlas, then applies the palette grade.
 * Cell sizes are CSS px; the shaders work in device px.
 */

/** Rock glyph cell edge in CSS px (resting) and at the end of a transition. */
export const CELL = { desktop: 8, low: 7, transition: 16 };
/** Figure (horse/rider) shadow glyph cell in CSS px. */
const FIGURE_CELL = 5.5;
/** Zoom range of the resting cell size (follow camera: near → smaller cells, far → larger). */
const CELL_SCALE = { min: 0.75, max: 1.3 };
/** sceneRT scale; `software` applies on a software rasteriser (SwiftShader etc.), any tier. */
export const RT_SCALE = { desktop: 1, low: 0.66, software: 0.5 };
/** Transition progress by which every class has turned into glyphs. */
const ALL_GLYPH_AT = 0.3;

export interface AsciiPass {
	readonly target: WebGLRenderTarget;
	readonly atlas: GlyphAtlas;
	/** Current main-grid cell edge in device px, and the canvas height in device px. */
	readonly cellPx: number;
	readonly heightPx: number;
	resize(width: number, height: number, dpr: number, lowTier: boolean): void;
	setTime(seconds: number): void;
	/** 0 = resting (base cells), 1 = flat VALLEY_FOG with cells grown to `CELL.transition`. */
	setTransition(p: number): void;
	/** Resting cell size factor tied to the camera zoom (clamped to 0.75 … 1.3). */
	setCellScale(scale: number): void;
	/** Scene → sceneRT → cellRT → default framebuffer; restores the previous render target. */
	render(renderer: WebGLRenderer, scene: Object3D, camera: Camera): void;
	/**
	 * Compiles the scene and both pass programs ahead of time (during the idle preload), so the
	 * first valley frame at the fog swap does not stall on synchronous shader compilation.
	 */
	compile(renderer: WebGLRenderer, scene: Object3D, camera: Camera): Promise<void>;
	/** Context restore: redraw and re-upload the atlas canvas. */
	restore(): void;
	dispose(): void;
}

/** True when the context is a CPU rasteriser, where full-resolution frames are far too slow. */
function isSoftware(renderer: WebGLRenderer) {
	const gl = renderer.getContext();
	const info = gl.getExtension('WEBGL_debug_renderer_info');
	const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
	return /swiftshader|llvmpipe|softpipe|software/i.test(name);
}

function target(depthBuffer: boolean) {
	return new WebGLRenderTarget(1, 1, {
		format: RGBAFormat,
		type: UnsignedByteType,
		minFilter: NearestFilter,
		magFilter: NearestFilter,
		generateMipmaps: false,
		depthBuffer,
		stencilBuffer: false
	});
}

export async function createAsciiPass(options: { lowTier: boolean }): Promise<AsciiPass> {
	// Atlas tile ≈ 2× the on-screen cell (device px), so linear minification stays clean.
	const ratio = Math.min(window.devicePixelRatio || 1, options.lowTier ? 1 : 1.5);
	const base = options.lowTier ? CELL.low : CELL.desktop;
	const tile = Math.min(32, Math.max(12, Math.round(base * ratio * 2)));
	const atlas = await createGlyphAtlas({ tile });
	const sceneRT = target(true);
	// Below full resolution the pixel pass upscales colour bilinearly (class reads stay texelFetch).
	sceneRT.texture.minFilter = LinearFilter;
	sceneRT.texture.magFilter = LinearFilter;
	const cellRT = target(false);

	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
	// Grid uniforms are shared objects: both passes always see the same grid.
	const grid = {
		uResolution: { value: new Vector2(1, 1) },
		uCell: { value: 8 },
		uAllGlyph: { value: 0 }
	};
	const time = { value: 0 };
	const mossTile = (glyph: string) => Math.max(1, atlas.ramp.indexOf(glyph));
	const cellMaterial = new ShaderMaterial({
		vertexShader: POST_VERTEX,
		fragmentShader: CELL_FRAGMENT,
		uniforms: {
			...grid,
			uScene: { value: sceneRT.texture },
			uTime: time,
			uRock: { value: new Vector2(ROCK.floor, ROCK.hi) },
			// Tiles for mossy rock cells (the ramp is sorted at runtime, so look them up).
			uMossTiles: { value: new Vector3(mossTile('@'), mossTile('0'), mossTile('o')) }
		},
		depthTest: false,
		depthWrite: false
	});
	const pixelMaterial = new ShaderMaterial({
		vertexShader: POST_VERTEX,
		fragmentShader: PIXEL_FRAGMENT,
		uniforms: {
			...grid,
			uCells: { value: cellRT.texture },
			uScene: { value: sceneRT.texture },
			uAtlas: { value: atlas.texture },
			uFogMix: { value: 0 },
			uFog: { value: displayColor(VALLEY_FOG) },
			uFullRes: { value: 1 },
			uFigureCell: { value: FIGURE_CELL }
		},
		depthTest: false,
		depthWrite: false
	});
	const cellScene = new Scene();
	const pixelScene = new Scene();
	const cellTriangle = new Mesh(geometry, cellMaterial);
	const pixelTriangle = new Mesh(geometry, pixelMaterial);
	cellTriangle.frustumCulled = false;
	pixelTriangle.frustumCulled = false;
	cellScene.add(cellTriangle);
	pixelScene.add(pixelTriangle);
	const flat = new Camera();

	const view = { width: 1, height: 1, dpr: 1, base: CELL.desktop, lowTier: false };
	let software: boolean | null = null;
	let p = 0;
	let cellScale = 1;

	function sizeScene() {
		const scale = software ? RT_SCALE.software : view.lowTier ? RT_SCALE.low : RT_SCALE.desktop;
		const w = Math.max(1, Math.round(view.width * scale));
		const h = Math.max(1, Math.round(view.height * scale));
		if (sceneRT.width !== w || sceneRT.height !== h) sceneRT.setSize(w, h);
		pixelMaterial.uniforms.uFullRes.value = scale >= 1 ? 1 : 0;
	}

	/** Checked once, on the first compile or render (the pass gets the renderer there). */
	function detect(renderer: WebGLRenderer) {
		if (software !== null) return;
		software = isSoftware(renderer);
		if (software) sizeScene();
	}

	/** Grid for a cell edge (device px). */
	function layout(cell: number) {
		return { cell, cols: Math.ceil(view.width / cell), rows: Math.ceil(view.height / cell) };
	}

	function updateCells() {
		const base = view.base * cellScale;
		const css = base + (CELL.transition - base) * ease.smooth(0, 1, p);
		const g = layout(Math.max(2, css * view.dpr));
		grid.uCell.value = g.cell;
		if (g.cols * 2 > cellRT.width || g.rows > cellRT.height) {
			cellRT.setSize(Math.max(cellRT.width, g.cols * 2), Math.max(cellRT.height, g.rows));
		}
		// Only the used corner of cellRT is resolved (cells grow during transitions).
		cellRT.viewport.set(0, 0, g.cols * 2, g.rows);
	}

	return {
		target: sceneRT,
		atlas,
		get cellPx() {
			return grid.uCell.value;
		},
		get heightPx() {
			return view.height;
		},
		resize(width, height, dpr, lowTier) {
			const w = Math.max(1, Math.floor(width * dpr));
			const h = Math.max(1, Math.floor(height * dpr));
			grid.uResolution.value.set(w, h);
			view.width = w;
			view.height = h;
			view.dpr = dpr;
			view.lowTier = lowTier;
			view.base = lowTier ? CELL.low : CELL.desktop;
			sizeScene();
			// Allocate for the smallest (resting, zoomed-in) cells once; transitions and zoom-out
			// only shrink the used area.
			const g = layout(Math.max(2, view.base * CELL_SCALE.min * dpr));
			pixelMaterial.uniforms.uFigureCell.value = Math.max(3, FIGURE_CELL * dpr);
			cellRT.setSize(g.cols * 2, g.rows);
			updateCells();
		},
		setTime(seconds) {
			time.value = seconds;
		},
		setCellScale(scale) {
			const next = Math.min(CELL_SCALE.max, Math.max(CELL_SCALE.min, scale));
			if (Math.abs(next - cellScale) < 0.002) return;
			cellScale = next;
			updateCells();
		},
		setTransition(next) {
			p = Math.min(1, Math.max(0, next));
			pixelMaterial.uniforms.uFogMix.value = p >= 1 ? 1 : ease.smooth(0.45, 1, p);
			grid.uAllGlyph.value = ease.smooth(0, ALL_GLYPH_AT, p);
			updateCells();
		},
		render(renderer, scene, camera) {
			detect(renderer);
			const previous = renderer.getRenderTarget();
			const autoClear = renderer.autoClear;
			// At p = 1 the pixel pass paints flat fog: the scene and cell passes are skipped.
			if (pixelMaterial.uniforms.uFogMix.value < 1) {
				renderer.setRenderTarget(sceneRT);
				renderer.render(scene, camera);
				// The triangles cover every texel/pixel they own: no clears needed.
				renderer.autoClear = false;
				renderer.setRenderTarget(cellRT);
				renderer.render(cellScene, flat);
			}
			renderer.autoClear = false;
			renderer.setRenderTarget(null);
			renderer.render(pixelScene, flat);
			renderer.autoClear = autoClear;
			renderer.setRenderTarget(previous);
		},
		async compile(renderer, scene, camera) {
			detect(renderer);
			// Program keys depend on the bound target, so compile each scene against its own.
			const previous = renderer.getRenderTarget();
			const jobs: Promise<unknown>[] = [];
			renderer.setRenderTarget(sceneRT);
			jobs.push(renderer.compileAsync(scene, camera));
			renderer.setRenderTarget(cellRT);
			jobs.push(renderer.compileAsync(cellScene, flat));
			renderer.setRenderTarget(null);
			jobs.push(renderer.compileAsync(pixelScene, flat));
			renderer.setRenderTarget(previous);
			await Promise.all(jobs);
		},
		restore() {
			atlas.restore();
		},
		dispose() {
			cellScene.remove(cellTriangle);
			pixelScene.remove(pixelTriangle);
			geometry.dispose();
			cellMaterial.dispose();
			pixelMaterial.dispose();
			sceneRT.dispose();
			cellRT.dispose();
			atlas.dispose();
		}
	};
}
