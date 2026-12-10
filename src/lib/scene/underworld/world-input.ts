import { INTERACTIVE, PANEL_SELECTOR } from '../snap-input';

/**
 * World input for the valley (Phase 3A). The scene canvas sits behind the page
 * (`pointer-events: none`), so input is read from window-level events and filtered: anything
 * over the UI (links, buttons, the content panel, the header, the audio controls, the Surface
 * return button) never reaches the world. Keys: WASD / arrows move screen-relatively (the camera
 * looks down -z: up = -z, right = +x), Shift gallops. A tap (pointer moved < 6 px, < 600 ms)
 * sends the horse to the ground point under it. `enabled` is driven by the page (underworld,
 * resting, no panel open); disabling releases held keys.
 */

const UI = [
	INTERACTIVE,
	PANEL_SELECTOR,
	'header',
	'nav',
	'[data-home-header]',
	'[data-surface-return]',
	'.surface-overlay',
	'[role="dialog"]'
].join(', ');

const KEYS: Record<string, readonly [number, number]> = {
	w: [0, -1],
	arrowup: [0, -1],
	s: [0, 1],
	arrowdown: [0, 1],
	a: [-1, 0],
	arrowleft: [-1, 0],
	d: [1, 0],
	arrowright: [1, 0]
};

const TAP_PX = 6;
const TAP_MS = 600;

export interface WorldInputOptions {
	/** World direction (normalised, or 0,0) and the gallop modifier, on every change. */
	onKeys(x: number, z: number, gallop: boolean): void;
	onTap(clientX: number, clientY: number): void;
}

export interface WorldInput {
	setEnabled(enabled: boolean): void;
	dispose(): void;
}

const overUi = (target: EventTarget | null) =>
	target instanceof Element && target.closest(UI) !== null;

function typing(target: EventTarget | null) {
	if (!(target instanceof HTMLElement)) return false;
	return (
		target.isContentEditable ||
		target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !==
			null
	);
}

export function createWorldInput(options: WorldInputOptions): WorldInput {
	const held = new Set<string>();
	let shift = false;
	let enabled = false;
	let down: { id: number; x: number; y: number; at: number } | null = null;

	function emit() {
		let x = 0;
		let z = 0;
		for (const key of held) {
			x += KEYS[key][0];
			z += KEYS[key][1];
		}
		const len = Math.hypot(x, z);
		options.onKeys(len ? x / len : 0, len ? z / len : 0, shift);
	}

	function release() {
		if (held.size === 0 && !shift) return;
		held.clear();
		shift = false;
		emit();
	}

	function onKeyDown(event: KeyboardEvent) {
		if (!enabled || event.altKey || event.ctrlKey || event.metaKey) return;
		if (typing(event.target) || typing(document.activeElement)) return;
		if (event.key === 'Shift') {
			shift = true;
			emit();
			return;
		}
		const key = event.key.toLowerCase();
		if (!(key in KEYS)) return;
		// Arrows inside the open content panel scroll it, not the horse.
		const active = document.activeElement;
		if (key.startsWith('arrow') && active instanceof Element && active.closest(PANEL_SELECTOR))
			return;
		event.preventDefault();
		if (held.has(key)) return;
		held.add(key);
		emit();
	}

	function onKeyUp(event: KeyboardEvent) {
		if (event.key === 'Shift') {
			if (shift) {
				shift = false;
				emit();
			}
			return;
		}
		const key = event.key.toLowerCase();
		if (held.delete(key)) emit();
	}

	function onPointerDown(event: PointerEvent) {
		if (!enabled || !event.isPrimary || event.button !== 0 || overUi(event.target)) {
			down = null;
			return;
		}
		down = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
	}

	function onPointerUp(event: PointerEvent) {
		const start = down;
		down = null;
		if (!start || !enabled || event.pointerId !== start.id || overUi(event.target)) return;
		if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_PX) return;
		if (performance.now() - start.at > TAP_MS) return;
		options.onTap(event.clientX, event.clientY);
	}

	function onPointerCancel() {
		down = null;
	}

	window.addEventListener('keydown', onKeyDown);
	window.addEventListener('keyup', onKeyUp);
	window.addEventListener('blur', release);
	window.addEventListener('pointerdown', onPointerDown);
	window.addEventListener('pointerup', onPointerUp);
	window.addEventListener('pointercancel', onPointerCancel);

	return {
		setEnabled(next) {
			enabled = next;
			if (!next) {
				down = null;
				release();
			}
		},
		dispose() {
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			window.removeEventListener('blur', release);
			window.removeEventListener('pointerdown', onPointerDown);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerCancel);
			held.clear();
		}
	};
}
