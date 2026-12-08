import { pushState, replaceState } from '$app/navigation';
import { page } from '$app/state';
import type { LayerId } from './types';

export type HomeLayer = 'surface' | 'diving' | 'underworld' | 'rising';

export const LAYER_KEY = 'ozerk.home-layer.v1';

/** Milliseconds. Dive and rise each take ~1 s; input stays locked for the transition. */
export const LAYER_TIMING = {
	dive: 1000,
	camera: 800,
	blackout: 700,
	fadeOut: 300,
	rise: 1000,
	riseSwap: 300,
	cooldown: 600,
	reducedFade: 220
} as const;

export interface LayerHooks {
	/** Surface camera falls into the meadow. */
	dive(ms: number): void;
	/** Surface shown at its dived pose, then rewound. Resolves once it is on the canvas. */
	rise(ms: number): Promise<unknown> | void;
	/** Resolves once the layer is the one being drawn (its chunk may still be loading). */
	show(layer: LayerId): Promise<unknown> | void;
	sound(): void;
	scrollTop(): void;
	/** A transition finished; the page restores keyboard focus here. */
	settled?(layer: LayerId): void;
}

export function readStoredLayer(): LayerId {
	try {
		return window.sessionStorage.getItem(LAYER_KEY) === 'underworld' ? 'underworld' : 'surface';
	} catch {
		return 'surface';
	}
}

function storeLayer(layer: LayerId) {
	try {
		window.sessionStorage.setItem(LAYER_KEY, layer);
	} catch {
		// Storage may be unavailable; the layer then simply starts at the Surface next time.
	}
}

const wantsUnderworld = () => page.state.layer === 'underworld';

/**
 * surface → diving → underworld → rising → surface.
 * History is the source of truth: diving pushes one shallow entry (only when the current entry
 * is not already the Underworld), rising goes `history.back()` over the entry we pushed, so
 * repeated cycles never grow the stack. Browser Back from the Underworld therefore rises.
 */
export class HomeLayerState {
	layer = $state<HomeLayer>('surface');
	/** Target opacity of the scene (canvas or CSS fallback) and how fast to get there. */
	sceneVisible = $state(true);
	sceneFade = $state(800);
	/** Rise-gesture progress for the ↑ Surface ring, 0..1. */
	pull = $state(0);
	/** The Underworld content is fading out ahead of a rise (before history moves). */
	exiting = $state(false);

	#hooks: LayerHooks;
	#reduced: () => boolean;
	// Plain bookkeeping, not reactive state.
	#timers: ReturnType<typeof setTimeout>[] = [];
	#coolUntil = 0;
	#ownsEntry = false;
	#synced = false;
	#disposed = false;

	constructor(hooks: LayerHooks, reduced: () => boolean) {
		this.#hooks = hooks;
		this.#reduced = reduced;
	}

	get settled() {
		return this.layer === 'surface' || this.layer === 'underworld';
	}

	/** Idle: settled and past the post-transition cooldown (trackpad momentum guard). */
	get idle() {
		return this.settled && performance.now() >= this.#coolUntil;
	}

	get cooling() {
		return this.settled && performance.now() < this.#coolUntil;
	}

	/** Restores the layer the visitor left (shallow state, else session storage). */
	start() {
		const initial: LayerId =
			wantsUnderworld() || readStoredLayer() === 'underworld' ? 'underworld' : 'surface';
		this.layer = initial;
		storeLayer(initial);
		if (initial === 'underworld' && wantsUnderworld()) this.#synced = true;
		else {
			// Mark this entry with the layer actually shown. After a reload SvelteKit starts with an
			// empty page.state while the raw entry may still say "underworld"; a later Back onto it
			// would otherwise dive. The router finishes starting right after the first mount.
			this.#later(() => {
				try {
					replaceState('', initial === 'underworld' ? { layer: 'underworld' } : {});
				} catch {
					// Leave history alone if the router refuses; the layer still works.
				}
				this.#synced = true;
				this.reconcile();
			}, 0);
		}
		return initial;
	}

	requestDive() {
		if (!this.#synced || !this.idle || this.layer !== 'surface') return false;
		if (!wantsUnderworld()) {
			pushState('', { layer: 'underworld' });
			this.#ownsEntry = true;
		}
		this.reconcile();
		return true;
	}

	requestRise() {
		if (!this.#synced || !this.idle || this.layer !== 'underworld' || this.exiting) return false;
		this.pull = 0;
		// Fade the content first: going back restores the Surface entry's scroll (0, 0) at once,
		// which would otherwise show as a jump.
		this.exiting = true;
		this.#later(
			() => {
				if (this.#ownsEntry && wantsUnderworld()) {
					// popstate updates page.state; the page's effect calls reconcile().
					this.#ownsEntry = false;
					history.back();
					this.#later(() => {
						// Safety net if the popstate never arrives (e.g. history was altered elsewhere).
						if (this.layer === 'underworld' && wantsUnderworld()) {
							replaceState('', {});
							this.reconcile();
						}
						this.exiting = false;
					}, 700);
				} else {
					replaceState('', {});
					this.reconcile();
				}
			},
			this.#reduced() ? 0 : 180
		);
		return true;
	}

	/** Brings the layer in line with history; deferred while a transition or cooldown runs. */
	reconcile() {
		if (this.#disposed || !this.#synced || !this.settled) return;
		if (this.cooling) {
			this.#later(() => this.reconcile(), this.#coolUntil - performance.now() + 5);
			return;
		}
		const want = wantsUnderworld();
		if (want && this.layer === 'surface') {
			// A dive driven by Forward still has this page's Surface entry right behind it.
			this.#ownsEntry = true;
			this.#dive();
		} else if (!want && this.layer === 'underworld') {
			this.#ownsEntry = false;
			this.#rise();
		}
	}

	setPull(value: number) {
		this.pull = this.layer === 'underworld' ? Math.max(0, Math.min(1, value)) : 0;
	}

	dispose() {
		this.#disposed = true;
		for (const timer of this.#timers) clearTimeout(timer);
		this.#timers = [];
	}

	#later(run: () => void, ms: number) {
		const timer = setTimeout(() => {
			this.#timers = this.#timers.filter((pending) => pending !== timer);
			if (!this.#disposed) run();
		}, ms);
		this.#timers.push(timer);
	}

	#settle(layer: LayerId) {
		this.layer = layer;
		this.#coolUntil = performance.now() + LAYER_TIMING.cooldown;
		this.#later(() => this.reconcile(), LAYER_TIMING.cooldown + 5);
		this.#hooks.settled?.(layer);
	}

	/** Shows the scene again only once the target layer is actually drawn. */
	#reveal(ready: Promise<unknown> | void, fade: number) {
		void Promise.resolve(ready).finally(() => {
			if (this.#disposed) return;
			this.sceneFade = fade;
			this.sceneVisible = true;
		});
	}

	#dive() {
		const t = LAYER_TIMING;
		const reduced = this.#reduced();
		this.layer = 'diving';
		this.pull = 0;
		// Saved now, so leaving for Projects mid-transition returns to where the visitor went.
		storeLayer('underworld');
		this.#hooks.sound();
		if (reduced) {
			this.sceneFade = t.reducedFade;
			this.sceneVisible = false;
			this.#later(() => {
				this.#hooks.scrollTop();
				this.#reveal(this.#hooks.show('underworld'), t.reducedFade);
				this.#settle('underworld');
			}, t.reducedFade);
			return;
		}
		this.#hooks.dive(t.camera);
		this.#later(() => {
			this.sceneFade = t.dive - t.blackout;
			this.sceneVisible = false;
		}, t.blackout);
		this.#later(() => {
			this.#hooks.scrollTop();
			this.#reveal(this.#hooks.show('underworld'), 600);
			this.#settle('underworld');
		}, t.dive);
	}

	#rise() {
		const t = LAYER_TIMING;
		const reduced = this.#reduced();
		this.layer = 'rising';
		this.exiting = false;
		this.pull = 0;
		storeLayer('surface');
		this.#hooks.sound();
		this.sceneFade = reduced ? t.reducedFade : t.fadeOut;
		this.sceneVisible = false;
		const swap = reduced ? t.reducedFade : t.riseSwap;
		this.#later(() => {
			this.#hooks.scrollTop();
			this.#reveal(
				this.#hooks.rise(reduced ? 0 : t.rise - t.riseSwap),
				reduced ? t.reducedFade : 450
			);
		}, swap);
		this.#later(() => this.#settle('surface'), reduced ? swap * 2 : t.rise);
	}
}
