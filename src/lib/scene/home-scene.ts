import { WebGLRenderer } from 'three';
import { flowerCount } from './flower-geometry';
import { createSurfaceLayer, NIGHT, type SurfaceLayer } from './surface';
import { TIMING, VALLEY_FOG, WAVE_DARK } from './timing';
import type { LayerId, PointerState, SceneLayer, TransitionDirection } from './types';

export type { LayerId, SceneLayer } from './types';
export type SceneStatus = 'ready' | 'paused' | 'fallback';
/**
 * How a colour-matched transition ended. `done`: both halves played. `late`: the next layer was
 * not ready within `holdMax`; the canvas keeps holding the fog and switches by itself once the
 * layer arrives. `failed`: the layer could not be built (status becomes 'fallback').
 */
export type TransitionResult = 'done' | 'late' | 'failed';

export interface TransitionOptions {
	/** The current layer plays setTransition(0 → 1, 'out') over this. */
	outMs: number;
	/** The next layer plays setTransition(1 → 0, 'in') over this. */
	inMs: number;
	/** Longest wait in the fog for the next layer's chunk and init (default TIMING.holdMax). */
	holdMax?: number;
}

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
	/**
	 * Two-layer transition with a colour-matched swap: the current layer sinks into the shared
	 * fog colour (p 0 → 1, 'out'), the canvas holds that flat colour until `to` is ready, then
	 * `to` emerges from the same colour (p 1 → 0, 'in'). Both layers paint the identical colour
	 * at p = 1, so the swap itself is invisible. Not used under reduced motion (CSS fade there).
	 */
	transition(to: LayerId, options: TransitionOptions): Promise<TransitionResult>;
	setPointer(x: number, y: number, active?: boolean): void;
	setReducedMotion(reduced: boolean): void;
	/** False when the Underworld can only be watched. */
	readonly live: boolean;
	/** Phase 3A: lets the underworld take keys and taps (page decides: resting, no panel). */
	setWorldInput(enabled: boolean): void;
	/** Phase 3A: wheel over the underworld zooms its camera. */
	zoom(deltaPx: number): void;
	dispose(): void;
}

type Tween = {
	layer: LayerId;
	from: number;
	to: number;
	dir: TransitionDirection;
	start: number;
	duration: number;
	done?: () => void;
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
	// The first Underworld, a valley, still stands behind `?world=valley`.
	const valley = new URLSearchParams(window.location.search).get('world') === 'valley';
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
	let transitionTicket = 0;
	let holding = false;
	let worldInput = false;
	// Dev-only frame meter (`?fps`); this branch is dropped from production builds.
	let meter: { frame(now: number, cpuMs: number): void; dispose(): void } | null = null;
	if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('fps')) {
		void import('./dev-fps').then(({ createFpsMeter }) => {
			if (!disposed) meter = createFpsMeter(() => ({ layer: active, calls: gl.info.render.calls }));
		});
	}

	function setStatus(next: SceneStatus) {
		if (status === next) return;
		status = next;
		options.onstatus(next);
	}

	function build(id: LayerId): Promise<SceneLayer | null> {
		if (id === 'surface') {
			surface = createSurfaceLayer({ flowers, dark: valley ? VALLEY_FOG : WAVE_DARK });
			return Promise.resolve(surface);
		}
		return valley
			? import('./underworld').then((module) => module.createUnderworldLayer())
			: import('./wave').then((module) => module.createWaveLayer());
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
					layer.bindHost?.({ wake });
					layer.setInputEnabled?.(worldInput);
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
		if (t >= 1) {
			const done = tween.done;
			tween = null;
			done?.();
		}
	}

	function draw(dt: number) {
		const layer = layers.get(active);
		// Never spend GPU on a hidden tab (resize and layer swaps can arrive while hidden).
		if (!layer || lost || disposed || document.hidden) return;
		advanceTween(performance.now());
		layer.update(time, dt, pointer);
		layer.render(gl);
		if (!reduced) for (const other of layers.values()) if (other !== layer) other.warm?.();
	}

	function frame(now: number) {
		raf = 0;
		if (disposed || lost || !visible || document.hidden) return;
		const dt = last ? Math.min(0.05, Math.max(0.001, (now - last) / 1000)) : 1 / 60;
		last = now;
		if (!reduced) time += dt;
		const cpu = meter ? performance.now() : 0;
		draw(dt);
		meter?.frame(now, performance.now() - cpu);
		if (!reduced || tween || holding || layers.get(active)?.busy?.())
			raf = requestAnimationFrame(frame);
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
			for (const [key, other] of layers) other.setActive?.(key === id);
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
		get live() {
			return layers.get('underworld')?.live ?? true;
		},
		show(id) {
			// A plain show (reduced motion, fallback) presents the layer at rest: a layer left at
			// p = 1 by an earlier canvas transition would otherwise stay flat fog.
			transitionTicket++;
			tween = null;
			holding = false;
			setTransition(id, 0, 'in');
			return show(id);
		},
		preload(id) {
			return ensure(id).then((layer) => layer !== null);
		},
		async transition(to, { outMs, inMs, holdMax = TIMING.holdMax }) {
			const ticket = ++transitionTicket;
			const from = active;
			const current = () => !disposed && ticket === transitionTicket;
			// Fetch and initialise the next layer while the current one plays out.
			const next = ensure(to);
			const play = (id: LayerId, p0: number, p1: number, dir: TransitionDirection, ms: number) =>
				new Promise<void>((resolve) => {
					setTransition(id, p0, dir);
					tween = {
						layer: id,
						from: p0,
						to: p1,
						dir,
						start: performance.now(),
						duration: reduced ? 0 : ms,
						done: resolve
					};
					draw(0);
					wake();
				});
			if (from !== to && layers.has(from)) {
				await play(from, transitions.get(from) ?? 0, 1, 'out', outMs);
			}
			if (!current()) return 'failed';
			// Hold the flat fog frame while the next layer finishes loading.
			holding = true;
			wake();
			let timer: ReturnType<typeof setTimeout> | undefined;
			const late = new Promise<'late'>((resolve) => {
				timer = setTimeout(() => resolve('late'), holdMax);
			});
			const layer = await Promise.race([next, late]);
			clearTimeout(timer);
			holding = false;
			if (!current()) return 'failed';
			if (layer === 'late') {
				// Keep the fog on screen; show() swaps the layer in by itself once it arrives.
				setTransition(to, 1, 'in');
				void show(to).then((shown) => {
					if (shown && current()) void play(to, 1, 0, 'in', inMs);
				});
				return 'late';
			}
			if (!layer) {
				await show(to);
				return 'failed';
			}
			setTransition(to, 1, 'in');
			if (!(await show(to)) || !current()) return 'failed';
			await play(to, 1, 0, 'in', inMs);
			return current() ? 'done' : 'failed';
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
		setWorldInput(enabled) {
			worldInput = enabled;
			for (const layer of layers.values()) layer.setInputEnabled?.(enabled);
		},
		zoom(deltaPx) {
			layers.get('underworld')?.zoom?.(deltaPx);
			wake();
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			cancelAnimationFrame(raf);
			raf = 0;
			tween = null;
			meter?.dispose();
			meter = null;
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
