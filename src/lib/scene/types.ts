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
	dispose(): void;
}
