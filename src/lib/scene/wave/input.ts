import { overUi, typing } from '../world-ui';

/**
 * Input for the wave. The canvas sits behind the page (`pointer-events: none`), so everything is
 * read from the window, and whatever happens over the UI never reaches the world.
 * Keys: WASD / arrows walk, Shift runs, Space jumps, C sits down or gets up.
 * Mouse or finger: hold to walk, drag to look, double tap (touch) to sit down or get up.
 */
export interface WaveInputTarget {
	press(code: string): void;
	/** No code: let go of everything. */
	release(code?: string): void;
	down(x: number, y: number): void;
	move(x: number, y: number): void;
	up(): void;
	wake(): void;
}

export interface WaveInput {
	setEnabled(enabled: boolean): void;
	dispose(): void;
}

const KEYS = new Set(
	'KeyW KeyA KeyS KeyD ArrowUp ArrowLeft ArrowDown ArrowRight ShiftLeft ShiftRight Space KeyC'.split(
		' '
	)
);
const TAP = { px: 10, ms: 250, gap: 320 };

export function createWaveInput(world: WaveInputTarget): WaveInput {
	let enabled = false;
	let held: { id: number; x: number; y: number; at: number; far: boolean } | null = null;
	let lastTap = -1e9;

	function release() {
		held = null;
		world.up();
		world.release();
	}

	function onKeyDown(event: KeyboardEvent) {
		if (!enabled || event.altKey || event.ctrlKey || event.metaKey) return;
		if (!KEYS.has(event.code) || typing(event.target) || typing(document.activeElement)) return;
		// Space on a focused button or link belongs to that button.
		if (event.code === 'Space' && overUi(document.activeElement)) return;
		event.preventDefault();
		if (!event.repeat) world.press(event.code);
		world.wake();
	}

	function onKeyUp(event: KeyboardEvent) {
		if (KEYS.has(event.code)) world.release(event.code);
	}

	function onPointerDown(event: PointerEvent) {
		if (!enabled || !event.isPrimary || event.button !== 0 || overUi(event.target)) return;
		held = {
			id: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			at: event.timeStamp,
			far: false
		};
		world.down(event.clientX, event.clientY);
		world.wake();
	}

	function onPointerMove(event: PointerEvent) {
		if (!held || event.pointerId !== held.id) return;
		if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > TAP.px) held.far = true;
		world.move(event.clientX, event.clientY);
		world.wake();
	}

	function onPointerUp(event: PointerEvent) {
		if (!held || event.pointerId !== held.id) return;
		const tap = !held.far && event.timeStamp - held.at < TAP.ms;
		held = null;
		world.up();
		if (event.type !== 'pointerup' || event.pointerType === 'mouse' || !tap) return;
		if (event.timeStamp - lastTap < TAP.gap) {
			lastTap = -1e9;
			world.press('KeyC');
		} else lastTap = event.timeStamp;
	}

	/** A long touch must walk, not select the page or open a menu. */
	function onLongTouch(event: Event) {
		if (enabled && held && !overUi(event.target)) event.preventDefault();
	}

	window.addEventListener('keydown', onKeyDown);
	window.addEventListener('keyup', onKeyUp);
	window.addEventListener('blur', release);
	window.addEventListener('pointerdown', onPointerDown);
	window.addEventListener('pointermove', onPointerMove);
	window.addEventListener('pointerup', onPointerUp);
	window.addEventListener('pointercancel', onPointerUp);
	window.addEventListener('contextmenu', onLongTouch);
	window.addEventListener('selectstart', onLongTouch);

	return {
		setEnabled(next) {
			enabled = next;
			// The browser must not turn a drag over the world into a page gesture.
			document.documentElement.style.touchAction = next ? 'none' : '';
			if (!next) release();
		},
		dispose() {
			document.documentElement.style.touchAction = '';
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			window.removeEventListener('blur', release);
			window.removeEventListener('pointerdown', onPointerDown);
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerUp);
			window.removeEventListener('contextmenu', onLongTouch);
			window.removeEventListener('selectstart', onLongTouch);
		}
	};
}
