/**
 * Underworld 4-layer palette (Phase 2.5). Display-space hex values (see color.ts). Scene
 * materials pick from here, and the final grade in the ASCII pixel pass pulls every frame back
 * toward these layers, so the look holds even where a material drifts.
 *
 *  shadow  #030508            crushed blacks (also the "no glyph" floor colour)
 *  emerald #0d2214 → #28542a  vegetation, dark root to lit tip
 *  moon    #cfe6ff, #ffffff   ice-blue highlights: lit rock ridges, water, spray, sparkles
 *  amber   #ffcf54, #e08a22   lanterns and hut windows only
 */
export const PALETTE = {
	shadow: '#030508',
	emeraldDark: '#0d2214',
	emeraldLight: '#28542a',
	moon: '#cfe6ff',
	white: '#ffffff',
	amber: '#ffcf54',
	amberDeep: '#e08a22'
} as const;

/** Lantern colours, alternating amber tones (shelter, About, Halkbank, village houses). */
export const LANTERN_COLOURS = [
	PALETTE.amber,
	PALETTE.amberDeep,
	PALETTE.amber,
	PALETTE.amberDeep
] as const;

/** Display-space hex → GLSL `vec3(r, g, b)` literal (no colour conversion, see color.ts). */
export function glslColor(hex: string) {
	const v = parseInt(hex.replace('#', ''), 16);
	const c = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => (x / 255).toFixed(4));
	return `vec3(${c.join(', ')})`;
}

/**
 * Final grade (end of the ASCII pixel pass), display space, pure ALU:
 *  1. crush darks: a toe that pulls low luma toward `shadow`;
 *  2. green mid-tones keep their luma but take the emerald band's hue (desaturated);
 *  3. highlights lean toward ice-blue `moon`.
 * Warm (amber/orange) hues are exempt from 2 and 3, and amber is too bright for 1, so lanterns
 * keep their colour. `shadow` maps to itself. Defines `vec3 gradeColor(vec3 c)`.
 */
export const GRADE_GLSL = /* glsl */ `
const vec3 GRADE_LUMA = vec3(0.2126, 0.7152, 0.0722);
const vec3 GRADE_SHADOW = ${glslColor(PALETTE.shadow)};
const vec3 GRADE_EM_DARK = ${glslColor(PALETTE.emeraldDark)};
const vec3 GRADE_EM_LIGHT = ${glslColor(PALETTE.emeraldLight)};
const vec3 GRADE_MOON = ${glslColor(PALETTE.moon)};

vec3 gradeColor(vec3 c) {
	float L = dot(c, GRADE_LUMA);
	float warm = smoothstep(0.06, 0.25, c.r - c.b);
	// 1. Crush darks toward the shadow layer.
	c = mix(GRADE_SHADOW, c, 0.3 + 0.7 * smoothstep(0.012, 0.1, L));
	L = dot(c, GRADE_LUMA);
	// 2. Green mid-tones: emerald hue at the same luma.
	float lo = dot(GRADE_EM_DARK, GRADE_LUMA);
	float hi = dot(GRADE_EM_LIGHT, GRADE_LUMA);
	vec3 band = mix(GRADE_EM_DARK, GRADE_EM_LIGHT, clamp((L - lo) / (hi - lo), 0.0, 1.0));
	vec3 em = band * (L / dot(band, GRADE_LUMA));
	float green = smoothstep(0.01, 0.06, c.g - max(c.r, c.b)) * (1.0 - smoothstep(0.35, 0.7, L));
	c = mix(c, em, green * 0.65 * (1.0 - warm));
	// 3. Highlights toward ice-blue.
	vec3 ice = min(GRADE_MOON * (L / dot(GRADE_MOON, GRADE_LUMA)), vec3(1.0));
	c = mix(c, ice, smoothstep(0.42, 0.95, L) * 0.45 * (1.0 - warm));
	return c;
}
`;
