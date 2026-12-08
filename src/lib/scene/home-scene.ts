import { WebGLRenderer } from 'three';
import { flowerCount } from './flower-geometry';
import { createSurfaceLayer, NIGHT, type SurfaceLayer } from './surface';
import type { LayerId, PointerState, SceneLayer, TransitionDirection } from './types';

export type { LayerId, SceneLayer } from './types';
export type SceneStatus = 'ready' | 'paused' | 'fallback';

export interface HomeSceneOptions {
	initialLayer: LayerId;
	reducedMotion: boolean;
	onstatus: (status: SceneStatus) => void;
}

export interface HomeSceneController {
	readonly layer: LayerId;
	readonly flowers: number;
	/** Make a layer the one being drawn (loads its chunk on first use). */
	show(layer: LayerId): Promise<boolean>;
	/** Load a layer ahead of time without drawing it. */
	preload(layer: LayerId): Promise<boolean>;
	/** Surface → camera falls into the meadow over `ms`. */
	dive(ms: number): void;
	/** Shows the Surface at its dived pose and plays the dive backwards over `ms`. */
	rise(ms: number): Promise<boolean>;
	setPointer(x: number, y: number, active?: boolean): void;
	setReducedMotion(reduced: boolean): void;
	dispose(): void;
}

type Tween = {
	layer: LayerId;
	from: number;
	to: number;
	dir: TransitionDirection;
	start: number;
	duration: number;
};

/**
 * One WebGLRenderer, one canvas, one RAF for every home layer. Mirrors createGridScan's
 * lifecycle: DPR cap, Resize/IntersectionObserver, visibilitychange, context loss/restore,
 * reduced motion (single frames only) and full disposal with forceContextLoss().
 * Only the active layer updates and draws, so two worlds never spend GPU at the same time.
 */
export function createHomeScene(
	canvas: HTMLCanvasElement,
	container: HTMLElement,
	options: HomeSceneOptions
): HomeSceneController | null {
	let renderer: WebGLRenderer;
	try {
		renderer = new WebGLRenderer({
			canvas,
			alpha: false,
			antialias: false,
			stencil: false,
			depth: true,
			powerPreference: 'low-power'
		});
	} catch {
		// three.js r163+ requires WebGL2; its constructor throws when no context is available.
		return null;
	}
	renderer.setClearColor(NIGHT, 1);
	const gl = renderer;

	const flowers = flowerCount();
	const layers = new Map<LayerId, SceneLayer>();
	const loading = new Map<LayerId, Promise<SceneLayer | null>>();
	const transitions = new Map<LayerId, number>();
	const pointer: PointerState = { x: 0, y: 0, active: false };
	const view = { width: 1, height: 1, ratio: 1 };
	let active: LayerId = options.initialLayer;
	let tween: Tween | null = null;
	let reduced = options.reducedMotion;
	let disposed = false;
	let lost = false;
	let visible = true;
	let raf = 0;
	let last = 0;
	let time = 0;
	let status: SceneStatus | null = null;
	let showTicket = 0;
	let surface: SurfaceLayer | null = null;

	function setStatus(next: SceneStatus) {
		if (status === next) return;
		status = next;
		options.onstatus(next);
	}

	function build(id: LayerId): Promise<SceneLayer | null> {
		if (id === 'surface') {
			surface = createSurfaceLayer({ flowers });
			return Promise.resolve(surface);
		}
		return import('./underworld-placeholder').then((module) => module.createUnderworldLayer());
	}

	function ensure(id: LayerId): Promise<SceneLayer | null> {
		const ready = layers.get(id);
		if (ready) return Promise.resolve(ready);
		let pending = loading.get(id);
		if (!pending) {
			pending = build(id)
				.then(async (layer) => {
					if (!layer) return null;
					if (disposed) {
						layer.dispose();
						return null;
					}
					await layer.init(gl);
					if (disposed) {
						layer.dispose();
						return null;
					}
					layer.setReducedMotion?.(reduced);
					layer.resize(view.width, view.height, view.ratio);
					const p = transitions.get(id);
					if (p !== undefined) layer.setTransition?.(p, 'out');
					layers.set(id, layer);
					return layer;
				})
				.catch(() => null)
				.finally(() => loading.delete(id));
			loading.set(id, pending);
		}
		return pending;
	}

	function setTransition(id: LayerId, p: number, dir: TransitionDirection) {
		transitions.set(id, p);
		layers.get(id)?.setTransition?.(p, dir);
	}

	function advanceTween(now: number) {
		if (!tween) return;
		const t = tween.duration > 0 ? Math.min(1, (now - tween.start) / tween.duration) : 1;
		setTransition(tween.layer, tween.from + (tween.to - tween.from) * t, tween.dir);
		if (t >= 1) tween = null;
	}

	function draw(dt: number) {
		const layer = layers.get(active);
		// Never spend GPU on a hidden tab (resize and layer swaps can arrive while hidden).
		if (!layer || lost || disposed || document.hidden) return;
		advanceTween(performance.now());
		layer.update(time, dt, pointer);
		layer.render(gl);
	}

	function frame(now: number) {
		raf = 0;
		if (disposed || lost || !visible || document.hidden) return;
		const dt = last ? Math.min(0.05, Math.max(0.001, (now - last) / 1000)) : 1 / 60;
		last = now;
		if (!reduced) time += dt;
		draw(dt);
		if (!reduced || tween) raf = requestAnimationFrame(frame);
		else last = 0;
	}

	function wake() {
		if (!raf && !disposed && !lost && visible && !document.hidden && layers.has(active)) {
			raf = requestAnimationFrame(frame);
		}
	}

	function resize() {
		if (disposed || lost) return;
		view.width = Math.max(1, container.clientWidth);
		view.height = Math.max(1, container.clientHeight);
		const mobile = window.matchMedia('(pointer: coarse)').matches || view.width < 768;
		view.ratio = Math.min(window.devicePixelRatio || 1, mobile ? 1 : 1.5);
		gl.setPixelRatio(view.ratio);
		gl.setSize(view.width, view.height, false);
		for (const layer of layers.values()) layer.resize(view.width, view.height, view.ratio);
		draw(0);
		wake();
	}

	function show(id: LayerId): Promise<boolean> {
		// Only the latest request may switch layers: a slow chunk must not steal the canvas later.
		const ticket = ++showTicket;
		return ensure(id).then((layer) => {
			if (disposed || ticket !== showTicket) return false;
			if (!layer) {
				// Draw nothing rather than keep the previous world running under a hidden canvas.
				active = id;
				cancelAnimationFrame(raf);
				raf = 0;
				setStatus('fallback');
				return false;
			}
			active = id;
			last = 0;
			if (!lost) {
				draw(0);
				setStatus(document.hidden || !visible ? 'paused' : 'ready');
			}
			wake();
			return true;
		});
	}

	function onPointerMove(event: PointerEvent) {
		if (event.pointerType !== 'mouse') return;
		pointer.x = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
		pointer.y = 1 - (event.clientY / Math.max(1, window.innerHeight)) * 2;
		pointer.active = true;
	}

	function onPointerLeave() {
		pointer.active = false;
	}

	function onVisibility() {
		cancelAnimationFrame(raf);
		raf = 0;
		last = 0;
		if (layers.has(active) && !lost) setStatus(document.hidden || !visible ? 'paused' : 'ready');
		wake();
	}

	function onContextLost() {
		// three.js calls preventDefault itself so the context can be restored.
		lost = true;
		cancelAnimationFrame(raf);
		raf = 0;
		setStatus('fallback');
	}

	function onContextRestored() {
		if (disposed) return;
		lost = false;
		last = 0;
		// three.js re-initialises its GL state; geometry and programs re-upload on the next render.
		resize();
		if (layers.has(active)) setStatus(document.hidden || !visible ? 'paused' : 'ready');
	}

	const observer = new ResizeObserver(resize);
	observer.observe(container);
	const intersection = new IntersectionObserver((entries) => {
		visible = entries.some((entry) => entry.isIntersecting);
		onVisibility();
	});
	intersection.observe(container);
	window.addEventListener('pointermove', onPointerMove, { passive: true });
	document.documentElement.addEventListener('pointerleave', onPointerLeave);
	window.addEventListener('blur', onPointerLeave);
	document.addEventListener('visibilitychange', onVisibility);
	canvas.addEventListener('webglcontextlost', onContextLost);
	canvas.addEventListener('webglcontextrestored', onContextRestored);
	resize();
	void show(active);

	return {
		get layer() {
			return active;
		},
		get flowers() {
			return surface?.flowerCount ?? 0;
		},
		show,
		preload(id) {
			return ensure(id).then((layer) => layer !== null);
		},
		dive(ms) {
			if (active !== 'surface') return;
			tween = {
				layer: 'surface',
				from: transitions.get('surface') ?? 0,
				to: 1,
				dir: 'out',
				start: performance.now(),
				duration: reduced ? 0 : ms
			};
			if (reduced) draw(0);
			wake();
		},
		rise(ms) {
			// The Surface waits at its dived pose, then plays the dive backwards.
			setTransition('surface', 1, 'in');
			return show('surface').then((shown) => {
				if (!shown) return false;
				tween = {
					layer: 'surface',
					from: 1,
					to: 0,
					dir: 'in',
					start: performance.now(),
					duration: reduced ? 0 : ms
				};
				draw(0);
				wake();
				return true;
			});
		},
		setPointer(x, y, isActive = true) {
			pointer.x = Math.max(-1, Math.min(1, x));
			pointer.y = Math.max(-1, Math.min(1, y));
			pointer.active = isActive;
		},
		setReducedMotion(value) {
			if (reduced === value) return;
			reduced = value;
			for (const layer of layers.values()) layer.setReducedMotion?.(value);
			cancelAnimationFrame(raf);
			raf = 0;
			last = 0;
			draw(0);
			wake();
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			cancelAnimationFrame(raf);
			raf = 0;
			observer.disconnect();
			intersection.disconnect();
			window.removeEventListener('pointermove', onPointerMove);
			document.documentElement.removeEventListener('pointerleave', onPointerLeave);
			window.removeEventListener('blur', onPointerLeave);
			document.removeEventListener('visibilitychange', onVisibility);
			canvas.removeEventListener('webglcontextlost', onContextLost);
			canvas.removeEventListener('webglcontextrestored', onContextRestored);
			for (const layer of layers.values()) layer.dispose();
			layers.clear();
			gl.dispose();
			gl.forceContextLoss();
		}
	};
}
