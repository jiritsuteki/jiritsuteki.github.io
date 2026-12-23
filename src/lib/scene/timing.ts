/**
 * Single source for every home-scene duration and curve (milliseconds unless noted).
 * Imported by the controller, the layers, the layer state and the Playwright specs, so a
 * change here moves all of them together. Plain TS: no Svelte or $app imports.
 */

export const DIVE = {
	/** Surface → Underworld, whole sequence. */
	total: 1800,
	/** Surface plays its dive (camera fall + flowers flung) over this. */
	out: 900,
	/** Underworld settles from the fog over this, after the swap. */
	in: 900,
	/** Fraction of `out` after which the Surface starts sinking into the valley fog colour. */
	sinkFrom: 0.6 / 0.9
} as const;

export const RISE = {
	/** Underworld → Surface, whole sequence (shorter than the dive: it should feel light). */
	total: 1200,
	/** The valley sinks back into fog and its cells grow. */
	out: 500,
	/** The Surface opens from the fog as the camera pulls back up. */
	in: 700
} as const;

export const TIMING = {
	dive: DIVE,
	rise: RISE,
	/** At the swap the outgoing layer holds the flat fog colour until the next layer is ready. */
	holdMax: 3000,
	/** Input stays locked this long after a transition settles (trackpad momentum guard). */
	cooldown: 600,
	/** Reduced motion and no-WebGL fallback: a plain opacity crossfade. */
	reducedFade: 220,
	/** CSS fade used when the canvas cannot run the colour-matched swap (fallback only). */
	fallbackFade: 300,
	/** The swoop starts this long after the dive begins, so its peak meets the swap. */
	swoopDelay: 200,
	/** Content panel slide; reduced motion uses `panelReduced` (opacity only). */
	panel: 320,
	panelReduced: 120
} as const;

/** Colour both layers show at the swap. Display-space sRGB, written to the screen as-is. */
export const WAVE_DARK = '#040405';
/** The same for the valley (`?world=valley`). */
export const VALLEY_FOG = '#0b1118';

export const ease = {
	linear: (t: number) => t,
	inQuad: (t: number) => t * t,
	outQuad: (t: number) => 1 - (1 - t) * (1 - t),
	outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
	inOutSine: (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t),
	/** 0 below `a`, 1 above `b`, smooth in between (GLSL smoothstep). */
	smooth: (a: number, b: number, t: number) => {
		const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
		return x * x * (3 - 2 * x);
	}
} as const;
