import { Color, type WebGLRenderer } from 'three';
import { audioState, type AudioState } from '$lib/audio/manager';
import { ease, WAVE_DARK } from '../timing';
import type { SceneLayer, TransitionDirection } from '../types';
import { createFilm, type Film } from './film';
import { createWaveInput, type WaveInput } from './input';
import { createWave } from './world';

type Wave = NonNullable<Awaited<ReturnType<typeof createWave>>>;

/**
 * Underworld layer: the wave. Lazy chunk (`import('./wave')`).
 *
 * The world is drawn by WebGPU on a canvas of its own, laid over the shared WebGL canvas; under it
 * the WebGL canvas only holds the flat swap colour. At p = 1 the wave's canvas is transparent, so
 * the swap itself is invisible; the eye then comes down while the light opens.
 *
 * Without WebGPU (or when the device is lost) a short silent film of the same place is shown.
 *
 * `world.js` and its neighbours are copied from the project's lab; this file, `input.ts` and
 * `film.ts` are what ties them to the site.
 */
export function createWaveLayer(): SceneLayer {
	const canvas = document.createElement('canvas');
	canvas.dataset.wave = '';
	canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0';
	const dark = new Color(WAVE_DARK);
	const before = new Color();
	let wave: Wave | null = null;
	let film: Film | null = null;
	let input: WaveInput | null = null;
	let host: { wake(): void } | null = null;
	let active = false;
	let inputOn = false;
	let disposed = false;
	let reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	let shown = 0;
	let warmed = 0;
	let audio: AudioState | null = null;
	const size = { width: 1, height: 1 };

	/** The world follows the site's volume and mute; it is silent whenever it is not on screen. */
	function syncSound() {
		if (!wave) return;
		const heard = active && !document.hidden && audio && !audio.muted ? audio.volume / 50 : 0;
		wave.sound.level(Math.min(1.2, heard));
		if (heard > 0 && navigator.userActivation?.hasBeenActive) void wave.sound.start();
	}

	const stopAudio = audioState.subscribe((value) => {
		audio = value;
		syncSound();
	});
	document.addEventListener('visibilitychange', syncSound);

	function applyOpacity() {
		const value = String(active ? shown : 0);
		canvas.style.opacity = value;
		if (film) film.element.style.opacity = value;
	}

	function useFilm() {
		if (film || disposed) return;
		input?.dispose();
		input = null;
		film = createFilm();
		canvas.replaceWith(film.element);
		film.setReducedMotion(reduced);
		film.setActive(active);
		applyOpacity();
	}

	return {
		get live() {
			return wave !== null && film === null;
		},
		async init(renderer: WebGLRenderer) {
			renderer.domElement.after(canvas);
			wave = await createWave(canvas, {
				calm: reduced,
				onlost: useFilm
			}).catch(() => null);
			if (disposed) {
				wave?.dispose();
				return;
			}
			if (!wave) {
				useFilm();
				return;
			}
			// Everything slow happens now, while the Surface is on screen: the programs, the strings.
			void wave.sound.prepare();
			wave.resize(Math.max(320, size.width), Math.max(240, size.height));
			// The canvas is let through by a breath, so the browser also prepares showing it.
			canvas.style.opacity = '0.004';
			for (let i = 0; i < 4; i++) {
				wave.tick(1 / 60);
				wave.paint(1 / 60);
				await wave.light()?.done();
				await new Promise((next) => setTimeout(next, 30));
			}
			applyOpacity();
			const world = wave;
			input = createWaveInput({
				press: (code) => world.press(code),
				release: (code) => world.release(code),
				down: (x, y) => world.pointer.down(x, y),
				move: (x, y) => world.pointer.move(x, y),
				up: () => world.pointer.up(),
				wake: () => host?.wake()
			});
			input.setEnabled(inputOn);
		},
		resize(width, height) {
			size.width = width;
			size.height = height;
			wave?.resize(width, height);
		},
		update() {
			// The wave keeps its own clock (see `render`).
		},
		render(renderer) {
			renderer.setRenderTarget(null);
			renderer.getClearColor(before);
			renderer.setClearColor(dark, 1);
			renderer.clear();
			renderer.setClearColor(before, 1);
			if (!film) wave?.frame(performance.now());
		},
		setTransition(p: number, dir: TransitionDirection) {
			if (dir === 'in' && p === 1 && wave && !reduced) wave.S.arrive = 1;
			shown = 1 - ease.smooth(0, 1, p);
			applyOpacity();
		},
		// Left alone for a few seconds, the browser lets the wave's GPU memory go, and the first frame
		// then takes half a second. A very small picture now and then keeps it.
		warm() {
			const now = performance.now();
			if (film || !wave || now - warmed < 700) return;
			warmed = now;
			wave.paint(1 / 60, 0.03);
		},
		setActive(on) {
			if (active === on) return;
			active = on;
			applyOpacity();
			film?.setActive(on);
			if (!on) wave?.release();
			syncSound();
		},
		setReducedMotion(value) {
			reduced = value;
			wave?.calm(value);
			film?.setReducedMotion(value);
		},
		bindHost(next) {
			host = next;
		},
		busy: () => active && !film && !!wave?.busy,
		setInputEnabled(on) {
			inputOn = on;
			input?.setEnabled(on);
			if (on) syncSound();
		},
		zoom(deltaPx) {
			wave?.zoom(deltaPx);
		},
		dispose() {
			disposed = true;
			stopAudio();
			document.removeEventListener('visibilitychange', syncSound);
			input?.dispose();
			film?.dispose();
			wave?.dispose();
			canvas.remove();
		}
	};
}
