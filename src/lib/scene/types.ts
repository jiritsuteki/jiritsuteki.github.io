import type { WebGLRenderer } from 'three';

export type LayerId = 'surface' | 'underworld';
export type TransitionDirection = 'in' | 'out';

/** Normalised pointer in -1..1 (y up). `active` is false for touch or when the mouse left. */
export interface PointerState {
	x: number;
	y: number;
	active: boolean;
}

/**
 * One world drawn by the home scene controller. The controller owns the renderer, canvas and
 * the single RAF; a layer owns its scene, camera and any post-process chain inside `render()`.
 */
export interface SceneLayer {
	init(renderer: WebGLRenderer): Promise<void> | void;
	resize(width: number, height: number, dpr: number): void;
	update(time: number, dt: number, input: PointerState): void;
	render(renderer: WebGLRenderer): void;
	/** 0 = resting, 1 = fully transitioned. The layer applies its own easing. */
	setTransition?(p: number, dir: TransitionDirection): void;
	/** Reduced motion: the layer must render a calm, static frame. */
	setReducedMotion?(reduced: boolean): void;
	/** Host hooks (Phase 3A): `wake` restarts a stopped RAF (reduced motion) on world input. */
	bindHost?(host: { wake(): void }): void;
	/** True while the layer animates something the visitor started (keeps the RAF alive). */
	busy?(): boolean;
	/** Called every frame while another layer is drawn: stay ready to take over. */
	warm?(): void;
	/** The layer became the one being drawn, or stopped being it. */
	setActive?(active: boolean): void;
	/** False when the visitor can only look (a film instead of a world). Default true. */
	readonly live?: boolean;
	/** World input (keys, taps) on/off: the page owns when the world may take it. */
	setInputEnabled?(enabled: boolean): void;
	/** Wheel over the world, CSS px (+ = zoom out). */
	zoom?(deltaPx: number): void;
	dispose(): void;
}
