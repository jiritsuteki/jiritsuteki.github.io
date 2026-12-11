import { pushState, replaceState } from '$app/navigation';
import { page } from '$app/state';
import type { TransitionResult } from './home-scene';
import { DIVE, RISE, TIMING } from './timing';
import type { LayerId } from './types';

export type HomeLayer = 'surface' | 'diving' | 'underworld' | 'rising';

export const LAYER_KEY = 'ozerk.home-layer.v1';
/** 'open' | 'closed'. Absent = the visitor has not reached the Underworld yet this session. */
export const PANEL_KEY = 'ozerk.home-panel.v1';

export interface LayerHooks {
	/**
	 * Colour-matched canvas transition to `to`. `undefined` = no canvas controller (no WebGL,
	 * lost context, failed chunk): the layer state then runs the CSS fade instead.
	 */
	transition(
		to: LayerId,
		timing: { outMs: number; inMs: number }
	): Promise<TransitionResult> | undefined;
	/** Resolves once the layer is the one being drawn (its chunk may still be loading). */
	show(layer: LayerId): Promise<unknown> | void;
	/** Resolves once the layer is built and initialised (used after a `late` transition). */
	ready?(layer: LayerId): Promise<unknown> | void;
	sound(): void;
	/** A transition finished; the page restores keyboard focus here. */
	settled?(layer: LayerId): void;
}

/** A request to open the content panel (and optionally scroll it to a section). */
export interface PanelRequest {
	seq: number;
	section: string | null;
	/** Move keyboard focus into the panel once it is open. */
	focus: boolean;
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

function readPanel(): 'open' | 'closed' | null {
	try {
		const value = window.sessionStorage.getItem(PANEL_KEY);
		return value === 'open' || value === 'closed' ? value : null;
	} catch {
		return null;
	}
}

function storePanel(open: boolean) {
	try {
		window.sessionStorage.setItem(PANEL_KEY, open ? 'open' : 'closed');
	} catch {
		// Without storage the panel starts closed on the next arrival.
	}
}

const wantsUnderworld = () => page.state.layer === 'underworld';

/**
 * surface → diving → underworld → rising → surface.
 * History is the source of truth: diving pushes one shallow entry (only when the current entry
 * is not already the Underworld), rising goes `history.back()` over the entry we pushed, so
 * repeated cycles never grow the stack. Browser Back from the Underworld therefore rises.
 *
 * The content panel is part of the Underworld: it can only be shown while the Underworld is
 * settled, and its open/closed preference survives dives and rises (session storage).
 */
export class HomeLayerState {
	layer = $state<HomeLayer>('surface');
	/** Target opacity of the scene (canvas or CSS fallback) and how fast to get there. */
	sceneVisible = $state(true);
	sceneFade = $state(800);
	/** A `late` transition: the CSS fallback covers the canvas until the layer is drawn. */
	sceneHold = $state(false);
	/** Rise-gesture progress for the ↑ Surface ring, 0..1. */
	pull = $state(0);
	/** The visitor's panel preference (shown only in the settled Underworld). */
	panelOpen = $state(false);
	/** Latest open request; the panel scrolls/focuses when its `seq` changes. */
	panelRequest = $state<PanelRequest | null>(null);
	/** First Underworld arrival this session: the panel toggle gets one quiet pulse. */
	attention = $state(false);

	/**
	 * The post-transition cooldown as reactive state. `idle` feeds `$derived` values on the page
	 * (world input); reading only `performance.now()` there left them stuck at the value computed
	 * at the moment of settling, i.e. world input off after every dive (Adım 2).
	 */
	#cool = $state(false);
	#hooks: LayerHooks;
	#reduced: () => boolean;
	// Plain bookkeeping, not reactive state.
	#timers: ReturnType<typeof setTimeout>[] = [];
	#coolUntil = 0;
	#ownsEntry = false;
	#synced = false;
	#disposed = false;
	#riseAsked = false;
	#ticket = 0;
	#requests = 0;

	constructor(hooks: LayerHooks, reduced: () => boolean) {
		this.#hooks = hooks;
		this.#reduced = reduced;
	}

	get settled() {
		return this.layer === 'surface' || this.layer === 'underworld';
	}

	/** Idle: settled and past the post-transition cooldown (trackpad momentum guard). */
	get idle() {
		return this.settled && !this.#cool;
	}

	get cooling() {
		return this.settled && this.#cool;
	}

	/** The panel is on screen: settled Underworld and the visitor wants it open. */
	get panelShown() {
		return this.layer === 'underworld' && this.panelOpen;
	}

	/** Restores the layer the visitor left (shallow state, else session storage). */
	start() {
		const initial: LayerId =
			wantsUnderworld() || readStoredLayer() === 'underworld' ? 'underworld' : 'surface';
		this.layer = initial;
		this.panelOpen = readPanel() === 'open';
		storeLayer(initial);
		if (initial === 'underworld') this.#arrive();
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
		if (!this.#synced || !this.idle || this.layer !== 'underworld' || this.#riseAsked) return false;
		this.pull = 0;
		// The document never scrolls on home, so history can move at once (no pre-fade needed).
		this.#riseAsked = true;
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
				this.#riseAsked = false;
			}, 700);
		} else {
			replaceState('', {});
			this.reconcile();
			this.#riseAsked = false;
		}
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

	/** Opens or closes the panel and remembers the choice for this session. */
	setPanel(open: boolean) {
		this.panelOpen = open;
		this.attention = false;
		storePanel(open);
	}

	/**
	 * Opens the panel, optionally scrolled to `#sectionId` (Phase 4 stops use this).
	 * Only in the Underworld; returns false elsewhere.
	 */
	openPanel(sectionId?: string, focus = true) {
		if (this.layer !== 'underworld') return false;
		this.setPanel(true);
		this.panelRequest = { seq: ++this.#requests, section: sectionId ?? null, focus };
		return true;
	}

	dispose() {
		this.#disposed = true;
		this.#ticket++;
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

	/** First arrival this session: closed panel by default plus one pulse on its toggle. */
	#arrive() {
		if (readPanel() !== null) return;
		storePanel(false);
		this.panelOpen = false;
		this.attention = !this.#reduced();
	}

	#settle(layer: LayerId) {
		this.layer = layer;
		this.#coolUntil = performance.now() + TIMING.cooldown;
		this.#cool = true;
		this.#later(() => this.#endCooldown(), TIMING.cooldown);
		this.#later(() => this.reconcile(), TIMING.cooldown + 5);
		if (layer === 'underworld') this.#arrive();
		else this.attention = false;
		this.#hooks.settled?.(layer);
	}

	/** Ends the cooldown once the latest settle's window has passed (a newer settle extends it). */
	#endCooldown() {
		const left = this.#coolUntil - performance.now();
		if (left > 0) this.#later(() => this.#endCooldown(), left);
		else this.#cool = false;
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
		this.layer = 'diving';
		this.pull = 0;
		// Saved now, so leaving for Projects mid-transition returns to where the visitor went.
		storeLayer('underworld');
		const canvas = this.#transition('underworld');
		// The swoop peaks at the swap; the CSS paths play it at once.
		if (canvas) this.#later(() => this.#hooks.sound(), TIMING.swoopDelay);
		else this.#hooks.sound();
	}

	#rise() {
		this.layer = 'rising';
		this.pull = 0;
		this.#riseAsked = false;
		storeLayer('surface');
		this.#hooks.sound();
		this.#transition('surface');
	}

	/**
	 * Runs the colour-matched canvas transition when the controller can, else a CSS fade
	 * (reduced motion: TIMING.reducedFade; no controller: TIMING.fallbackFade).
	 * Returns true when the canvas carries the transition.
	 */
	#transition(to: LayerId) {
		const ticket = ++this.#ticket;
		const reduced = this.#reduced();
		const timing = to === 'underworld' ? DIVE : RISE;
		this.sceneHold = false;
		const run = reduced
			? undefined
			: this.#hooks.transition(to, { outMs: timing.out, inMs: timing.in });
		if (run) {
			// A status flip mid-way (failed chunk) fades the CSS fallback in at this speed.
			this.sceneFade = TIMING.fallbackFade;
			this.sceneVisible = true;
			let finished = false;
			const finish = (result: TransitionResult) => {
				if (finished || this.#disposed || ticket !== this.#ticket) return;
				finished = true;
				if (result === 'late') {
					// Still loading: cover the waiting canvas with the CSS fallback, unlock now and
					// uncover once the layer is drawn (the canvas swaps it in by itself).
					this.sceneHold = true;
					void Promise.resolve(this.#hooks.ready?.(to)).finally(() => {
						if (!this.#disposed && ticket === this.#ticket) this.sceneHold = false;
					});
				}
				this.#settle(to);
			};
			void run.then(finish, () => finish('failed'));
			// Watchdog: a stalled canvas (hidden tab, lost context) must not keep input locked.
			this.#later(() => finish('late'), timing.out + TIMING.holdMax + timing.in + 1500);
			return true;
		}
		const fade = reduced ? TIMING.reducedFade : TIMING.fallbackFade;
		this.sceneFade = fade;
		this.sceneVisible = false;
		this.#later(() => {
			if (ticket !== this.#ticket) return;
			this.#reveal(this.#hooks.show(to), fade);
			this.#settle(to);
		}, fade);
		return false;
	}
}
