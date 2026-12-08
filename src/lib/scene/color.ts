import { Color } from 'three';

/**
 * Home-scene colour convention: shaders write display-space sRGB values straight to the screen
 * (the Surface has always done this), so a hex picked here is the hex the visitor sees. three's
 * `new Color('#hex')` would convert to linear first and show darker; this keeps the raw values.
 */
export function displayColor(hex: string): Color {
	const value = parseInt(hex.replace('#', ''), 16);
	return new Color().setRGB(
		((value >> 16) & 255) / 255,
		((value >> 8) & 255) / 255,
		(value & 255) / 255
	);
}
