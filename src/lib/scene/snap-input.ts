import type { HomeLayer } from './layer-state.svelte';

/** Thresholds for snapping between layers. Pixels are CSS pixels; times are milliseconds. */
export const SNAP = {
	diveWheel: 40,
	wheelGap: 250,
	diveSwipe: 48,
	/** Underworld → Surface needs the page to rest at the top first. */
	topDwell: 350,
	/** ...and a fresh gesture (a quiet gap), so scroll momentum from below never counts. */
	gestureGap: 140,
	riseWheel: 260,
	riseWindow: 500,
	risePull: 110,
	release: 220
} as const;

export interface SnapInputOptions {
	layer: () => HomeLayer;
	/** False while the loader runs or during the post-transition cooldown. */
	enabled: () => boolean;
	onDive: () => void;
	onRise: () => void;
	onPull: (progress: number) => void;
}

const INTERACTIVE =
	'input, textarea, select, button, a, summary, [contenteditable]:not([contenteditable="false"]), [role="slider"], .audio-controls';

function interactive(target: EventTarget | null) {
	return target instanceof Element && target.closest(INTERACTIVE) !== null;
}

function pixels(event: WheelEvent) {
	if (event.deltaMode === 1) return event.deltaY * 16;
	if (event.deltaMode === 2) return event.deltaY * window.innerHeight;
	return event.deltaY;
}

/**
 * Wheel, touch and keyboard snapping. Surface: a short downward gesture dives. Underworld: only
 * a deliberate pull at scrollTop 0 rises (the ↑ Surface button is the keyboard path), and the
 * pull is reported so the button can show a progress ring.
 */
export function createSnapInput(options: SnapInputOptions): () => void {
	let wheelSum = 0;
	let wheelAt = 0;
	let topSince: number | null = window.scrollY <= 0 ? performance.now() : null;
	let armed = false;
	let pullSum = 0;
	let pullStart = 0;
	let unarmedWheelAt = 0;
	let release: ReturnType<typeof setTimeout> | undefined;
	let touch: { y: number; fired: boolean; armed: boolean } | null = null;

	function atTop() {
		return window.scrollY <= 0;
	}

	function dwelled(now: number) {
		if (!atTop()) return false;
		if (topSince === null) topSince = now;
		return now - topSince >= SNAP.topDwell;
	}

	function resetPull() {
		clearTimeout(release);
		armed = false;
		pullSum = 0;
		options.onPull(0);
	}

	function onScroll() {
		if (atTop()) topSince ??= performance.now();
		else {
			topSince = null;
			if (armed || pullSum) resetPull();
		}
	}

	function onWheel(event: WheelEvent) {
		if (event.ctrlKey) return;
		const layer = options.layer();
		const now = performance.now();
		if (layer === 'diving' || layer === 'rising' || !options.enabled()) {
			// Loader, locked transition or cooldown: swallow momentum so it cannot scroll or re-trigger.
			event.preventDefault();
			wheelSum = 0;
			unarmedWheelAt = now;
			return;
		}
		const dy = pixels(event);
		if (layer === 'surface') {
			if (event.target instanceof Element && event.target.closest('.audio-controls')) return;
			event.preventDefault();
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
			return;
		}
		// Underworld: upward pull at the very top only.
		if (dy >= 0 || !atTop()) {
			if (armed) resetPull();
			if (!atTop()) unarmedWheelAt = now;
			return;
		}
		if (!armed) {
			const fresh = now - unarmedWheelAt >= SNAP.gestureGap;
			unarmedWheelAt = now;
			if (!dwelled(now) || !fresh) return;
			armed = true;
			pullSum = 0;
			pullStart = now;
		}
		if (now - pullStart > SNAP.riseWindow) {
			resetPull();
			unarmedWheelAt = now;
			return;
		}
		pullSum += -dy;
		options.onPull(Math.min(1, pullSum / SNAP.riseWheel));
		clearTimeout(release);
		release = setTimeout(() => {
			resetPull();
		}, SNAP.release);
		if (pullSum >= SNAP.riseWheel) {
			resetPull();
			options.onRise();
		}
	}

	function onTouchStart(event: TouchEvent) {
		if (event.touches.length !== 1) {
			touch = null;
			return;
		}
		const layer = options.layer();
		touch = {
			y: event.touches[0].clientY,
			fired: false,
			armed:
				layer === 'underworld' &&
				options.enabled() &&
				dwelled(performance.now()) &&
				!interactive(event.target)
		};
	}

	function onTouchMove(event: TouchEvent) {
		if (!touch || touch.fired || event.touches.length !== 1) return;
		const layer = options.layer();
		const y = event.touches[0].clientY;
		if (layer === 'surface' && options.enabled()) {
			if (touch.y - y >= SNAP.diveSwipe) {
				touch.fired = true;
				options.onDive();
			}
			return;
		}
		if (layer !== 'underworld' || !touch.armed) return;
		if (!atTop()) {
			touch.armed = false;
			options.onPull(0);
			return;
		}
		const pull = Math.max(0, y - touch.y);
		options.onPull(Math.min(1, pull / SNAP.risePull));
		if (pull >= SNAP.risePull) {
			touch.fired = true;
			options.onPull(0);
			options.onRise();
		}
	}

	function onTouchEnd() {
		if (touch?.armed) options.onPull(0);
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
	window.addEventListener('scroll', onScroll, { passive: true });
	window.addEventListener('touchstart', onTouchStart, { passive: true });
	window.addEventListener('touchmove', onTouchMove, { passive: true });
	window.addEventListener('touchend', onTouchEnd, { passive: true });
	window.addEventListener('touchcancel', onTouchEnd, { passive: true });
	window.addEventListener('keydown', onKey);

	return () => {
		clearTimeout(release);
		window.removeEventListener('wheel', onWheel);
		window.removeEventListener('scroll', onScroll);
		window.removeEventListener('touchstart', onTouchStart);
		window.removeEventListener('touchmove', onTouchMove);
		window.removeEventListener('touchend', onTouchEnd);
		window.removeEventListener('touchcancel', onTouchEnd);
		window.removeEventListener('keydown', onKey);
	};
}
