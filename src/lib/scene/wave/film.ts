import poster from './film/wave.jpg?url';
import video from './film/wave.mp4?url';

/** The same place as a short silent loop, for browsers without WebGPU. Fetched only when shown. */
export interface Film {
	element: HTMLVideoElement;
	setActive(on: boolean): void;
	setReducedMotion(on: boolean): void;
	dispose(): void;
}

export function createFilm(): Film {
	const element = document.createElement('video');
	element.muted = element.loop = element.playsInline = true;
	element.preload = 'none';
	element.poster = poster;
	element.dataset.waveFilm = '';
	element.style.cssText =
		'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;display:none';
	let active = false;
	let still = false;

	function sync() {
		element.style.display = active ? 'block' : 'none';
		if (active && !still) {
			if (!element.getAttribute('src')) element.src = video;
			// Refused (saving mode): the poster stays.
			element.play().catch(() => {});
		} else element.pause();
	}

	return {
		element,
		setActive(on) {
			active = on;
			sync();
		},
		setReducedMotion(on) {
			still = on;
			sync();
		},
		dispose() {
			element.pause();
			element.removeAttribute('src');
			element.load();
			element.remove();
		}
	};
}
