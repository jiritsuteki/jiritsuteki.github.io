import {
	BufferGeometry,
	Camera,
	Float32BufferAttribute,
	Mesh,
	NearestFilter,
	RGBAFormat,
	Scene,
	ShaderMaterial,
	UnsignedByteType,
	Vector2,
	WebGLRenderTarget,
	type Object3D,
	type WebGLRenderer
} from 'three';
import { displayColor } from '../color';
import { ease, VALLEY_FOG } from '../timing';
import { CELL_FRAGMENT, PIXEL_FRAGMENT, POST_VERTEX, REGIME } from './ascii-shaders';
import { createGlyphAtlas, type GlyphAtlas } from './glyph-atlas';

/**
 * Own ASCII pass (no EffectComposer):
 *  1. the scene renders into a low-resolution `sceneRT` (class in alpha);
 *  2. a cell pass resolves every cell once (average colour, class, halo, gradient, glyph or
 *     regime) into a tiny `cellRT` sized to the cell grid (two texels per cell);
 *  3. a pixel pass draws one non-indexed 3-vertex triangle to the default framebuffer, reading
 *     two cell texels + one atlas texel (one sceneRT texel on dither/water cells only).
 * Cell sizes are CSS px; the shaders work in device px.
 */

/** Base cell edge in CSS px. Low tier stays ≥ 6 (plan §2.5). */
export const CELL = { desktop: 9, low: 7, transition: 16, nearScale: 0.75, nearBand: 0.28 };
export const RT_SCALE = { desktop: 0.5, low: 0.33 };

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
	const atlas = await createGlyphAtlas({ tile: options.lowTier ? 16 : 24 });
	const sceneRT = target(true);
	const cellRT = target(false);

	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
	// Grid uniforms are shared objects: both passes always see the same grid.
	const grid = {
		uResolution: { value: new Vector2(1, 1) },
		uCell: { value: 8 },
		uNearCell: { value: 6 },
		uNearEdge: { value: 0 },
		uNearRows: { value: 0 }
	};
	const time = { value: 0 };
	const cellMaterial = new ShaderMaterial({
		vertexShader: POST_VERTEX,
		fragmentShader: CELL_FRAGMENT,
		uniforms: {
			...grid,
			uScene: { value: sceneRT.texture },
			uTime: time,
			uDark: { value: new Vector2(REGIME.darkLo, REGIME.darkHi) }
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
			uFog: { value: displayColor(VALLEY_FOG) }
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

	const view = { width: 1, height: 1, dpr: 1, base: CELL.desktop };
	let p = 0;

	/** Grid for a main cell edge (device px): exact tiling of the near band and the main grid. */
	function layout(cell: number) {
		const edge = Math.floor((view.height * CELL.nearBand) / cell) * cell;
		const nearRows = edge > 0 ? Math.max(1, Math.round(edge / (cell * CELL.nearScale))) : 0;
		const near = nearRows > 0 ? edge / nearRows : cell;
		const cols = Math.ceil(view.width / Math.min(cell, near));
		const rows = nearRows + Math.ceil((view.height - edge) / cell);
		return { cell, edge, near, nearRows, cols, rows };
	}

	function updateCells() {
		const css = view.base + (CELL.transition - view.base) * ease.smooth(0, 1, p);
		const g = layout(Math.max(2, css * view.dpr));
		grid.uCell.value = g.cell;
		grid.uNearEdge.value = g.edge;
		grid.uNearCell.value = g.near;
		grid.uNearRows.value = g.nearRows;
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
			const scale = lowTier ? RT_SCALE.low : RT_SCALE.desktop;
			sceneRT.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
			grid.uResolution.value.set(w, h);
			view.width = w;
			view.height = h;
			view.dpr = dpr;
			view.base = lowTier ? CELL.low : CELL.desktop;
			// Allocate for the smallest (resting) cells once; transitions only shrink the used area.
			const g = layout(Math.max(2, view.base * dpr));
			cellRT.setSize(g.cols * 2, g.rows);
			updateCells();
		},
		setTime(seconds) {
			time.value = seconds;
		},
		setTransition(next) {
			p = Math.min(1, Math.max(0, next));
			pixelMaterial.uniforms.uFogMix.value = p >= 1 ? 1 : ease.smooth(0.45, 1, p);
			updateCells();
		},
		render(renderer, scene, camera) {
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
