import type { HomeLayer } from './layer-state.svelte';

/** Thresholds for snapping between layers. Pixels are CSS pixels; times are milliseconds. */
export const SNAP = {
	diveWheel: 40,
	wheelGap: 250,
	diveSwipe: 48,
	/** Underworld → Surface needs a fresh gesture (a quiet gap), so momentum never counts. */
	gestureGap: 140,
	riseWheel: 260,
	riseWindow: 500,
	risePull: 110,
	release: 220
} as const;

/** The content panel scrolls natively: nothing inside it ever snaps or is prevented. */
export const PANEL_SELECTOR = '[data-panel]';

export interface SnapInputOptions {
	layer: () => HomeLayer;
	/** False while the loader runs or during the post-transition cooldown. */
	enabled: () => boolean;
	onDive: () => void;
	onRise: () => void;
	/** Underworld wheel over the world (Phase 3A: zooms the follow camera; CSS px, + = out). */
	onZoom: (deltaY: number) => void;
}

export const INTERACTIVE =
	'input, textarea, select, button, a, summary, [contenteditable]:not([contenteditable="false"]), [role="slider"], .audio-controls';

function interactive(target: EventTarget | null) {
	return target instanceof Element && target.closest(INTERACTIVE) !== null;
}

function inPanel(target: EventTarget | null) {
	return target instanceof Element && target.closest(PANEL_SELECTOR) !== null;
}

function pixels(event: WheelEvent) {
	if (event.deltaMode === 1) return event.deltaY * 16;
	if (event.deltaMode === 2) return event.deltaY * window.innerHeight;
	return event.deltaY;
}

/**
 * Wheel, touch and keyboard snapping. The home document never scrolls.
 * Surface: a short downward gesture dives. Underworld (Phase 3A): the wheel over the world
 * zooms the follow camera; rising is only the ↑ Surface button and Back (no pull-to-rise).
 * Wheel and touch inside the panel are left alone so it scrolls natively.
 */
export function createSnapInput(options: SnapInputOptions): () => void {
	let wheelSum = 0;
	let wheelAt = 0;
	let touch: { y: number; fired: boolean } | null = null;

	function onWheel(event: WheelEvent) {
		if (event.ctrlKey) return;
		if (inPanel(event.target)) return;
		const layer = options.layer();
		if (layer === 'diving' || layer === 'rising' || !options.enabled()) {
			// Loader, locked transition or cooldown: swallow momentum so it cannot re-trigger.
			event.preventDefault();
			wheelSum = 0;
			return;
		}
		if (event.target instanceof Element && event.target.closest('.audio-controls')) return;
		event.preventDefault();
		const dy = pixels(event);
		if (layer === 'underworld') {
			options.onZoom(dy);
			return;
		}
		const now = performance.now();
		if (now - wheelAt > SNAP.wheelGap) wheelSum = 0;
		wheelAt = now;
		if (dy <= 0) {
			wheelSum = 0;
			return;
		}
		wheelSum += dy;
		if (wheelSum >= SNAP.diveWheel) {
			wheelSum = 0;
			options.onDive();
		}
	}

	function onTouchStart(event: TouchEvent) {
		touch = event.touches.length === 1 ? { y: event.touches[0].clientY, fired: false } : null;
	}

	function onTouchMove(event: TouchEvent) {
		if (!touch || touch.fired || event.touches.length !== 1) return;
		if (options.layer() !== 'surface' || !options.enabled()) return;
		if (touch.y - event.touches[0].clientY >= SNAP.diveSwipe) {
			touch.fired = true;
			options.onDive();
		}
	}

	function onTouchEnd() {
		touch = null;
	}

	function onKey(event: KeyboardEvent) {
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
		if (options.layer() !== 'surface' || !options.enabled()) return;
		if (!['ArrowDown', 'PageDown', ' ', 'Spacebar'].includes(event.key)) return;
		if (event.key === ' ' && event.shiftKey) return;
		if (interactive(event.target) || interactive(document.activeElement)) return;
		event.preventDefault();
		options.onDive();
	}

	window.addEventListener('wheel', onWheel, { passive: false });
	window.addEventListener('touchstart', onTouchStart, { passive: true });
	window.addEventListener('touchmove', onTouchMove, { passive: true });
	window.addEventListener('touchend', onTouchEnd, { passive: true });
	window.addEventListener('touchcancel', onTouchEnd, { passive: true });
	window.addEventListener('keydown', onKey);

	return () => {
		window.removeEventListener('wheel', onWheel);
		window.removeEventListener('touchstart', onTouchStart);
		window.removeEventListener('touchmove', onTouchMove);
		window.removeEventListener('touchend', onTouchEnd);
		window.removeEventListener('touchcancel', onTouchEnd);
		window.removeEventListener('keydown', onKey);
	};
}
