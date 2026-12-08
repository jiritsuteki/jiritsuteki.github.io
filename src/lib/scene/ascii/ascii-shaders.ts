import { ATLAS, ATLAS_ROWS } from './glyph-atlas';

/**
 * GLSL for the ASCII pass and the material-class output used by every scene material.
 *
 * Material class k ∈ 0..7 is stored as k / 7 in the alpha of sceneRT (contract): 7 ground/rock/
 * sky (= clear alpha 1), 6 plant, 5 water, 4 warm light, 3 sparkle, 0 figure. Colours are
 * display-space values end to end (contract colour rule): no conversion anywhere.
 *
 * Two passes, both one non-indexed fullscreen triangle:
 *  1. Cell pass → cellRT, one fragment per cell texel. Every cell owns two texels:
 *       A (x = 2·col):     rgb = fill colour, a = code / 255
 *       B (x = 2·col + 1): rgb = glyph colour
 *     code: 0..32 atlas tile over the fill; 64 ordered dither; 128 + tile water (fill comes from
 *     the fine sceneRT pixel). Rows [0, nearRows) are the near-band grid, the rest the main grid.
 *  2. Pixel pass → default framebuffer: two texelFetch + one atlas fetch (one sceneRT fetch on
 *     dither and water cells only).
 */

export const CLASS = {
	figure: 0,
	sparkle: 3,
	warm: 4,
	water: 5,
	plant: 6,
	ground: 7
} as const;

/**
 * Fragment prelude for scene materials. Opaque materials end with `CLASS_OUT(colour, k)`;
 * additive effects end with `KEEP_OUT(colour)` and use keep-class blending (colour One/One,
 * alpha Zero/One) so the class underneath survives.
 */
export const CLASS_PRELUDE = /* glsl */ `
#define CLASS_OUT(c, k) gl_FragColor = vec4((c), float(k) / 7.0)
#define KEEP_OUT(c) gl_FragColor = vec4((c), 0.0)
`;

export const POST_VERTEX = /* glsl */ `
void main() {
	gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Shared regime thresholds (display luma). Below LO: glyphs; above HI: ordered dither. */
export const REGIME = { darkLo: 0.2, darkHi: 0.42 } as const;

const GRID = /* glsl */ `
uniform vec2 uResolution;
uniform float uCell;
uniform float uNearCell;
uniform float uNearEdge;
uniform float uNearRows;
`;

export const CELL_FRAGMENT = /* glsl */ `
#define RAMP_N ${ATLAS.rampN}.0
#define WATER_BASE ${ATLAS.waterBase}.0
#define PLANT_BASE ${ATLAS.plantBase}.0
#define WARM_N ${ATLAS.warmN}.0
${GRID}
uniform sampler2D uScene;
uniform float uTime;
uniform vec2 uDark;

float hash(vec2 p) {
	return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float luma(vec3 c) {
	return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

bool isClass(float a, float k) {
	return abs(a * 7.0 - k) < 0.5;
}

vec3 hueOf(vec3 c) {
	return c / max(max(c.r, c.g), max(c.b, 1e-4));
}

void main() {
	vec2 px = floor(gl_FragCoord.xy);
	float slot = px.x - 2.0 * floor(px.x * 0.5);
	bool inNear = px.y < uNearRows;
	vec2 cell = vec2(floor(px.x * 0.5), inNear ? px.y : px.y - uNearRows);
	float size = inNear ? uNearCell : uCell;
	float baseY = inNear ? 0.0 : uNearEdge;
	vec2 id = cell + (inNear ? vec2(0.0, 811.0) : vec2(0.0));
	vec2 centre = (vec2(cell.x * size, baseY + cell.y * size) + 0.5 * size) / uResolution;
	vec2 o = vec2(0.25 * size) / uResolution;

	// 5-tap cell average (centre + four quarter offsets).
	vec4 s0 = texture2D(uScene, centre);
	vec4 s1 = texture2D(uScene, centre + vec2(-o.x, -o.y));
	vec4 s2 = texture2D(uScene, centre + vec2(o.x, -o.y));
	vec4 s3 = texture2D(uScene, centre + vec2(-o.x, o.y));
	vec4 s4 = texture2D(uScene, centre + vec2(o.x, o.y));
	vec3 c = (s0.rgb + s1.rgb + s2.rgb + s3.rgb + s4.rgb) * 0.2;
	vec3 peak = max(max(max(s0.rgb, s1.rgb), max(s2.rgb, s3.rgb)), s4.rgb);
	float L = luma(c);
	float h = hash(id);

	// Sparkle and warm light are tiny: any tap counts. Keep the brightest tagged colour.
	vec3 spark = vec3(0.0);
	vec3 warm = vec3(0.0);
	if (isClass(s0.a, 3.0)) spark = max(spark, s0.rgb);
	if (isClass(s1.a, 3.0)) spark = max(spark, s1.rgb);
	if (isClass(s2.a, 3.0)) spark = max(spark, s2.rgb);
	if (isClass(s3.a, 3.0)) spark = max(spark, s3.rgb);
	if (isClass(s4.a, 3.0)) spark = max(spark, s4.rgb);
	if (isClass(s0.a, 4.0)) warm = max(warm, s0.rgb);
	if (isClass(s1.a, 4.0)) warm = max(warm, s1.rgb);
	if (isClass(s2.a, 4.0)) warm = max(warm, s2.rgb);
	if (isClass(s3.a, 4.0)) warm = max(warm, s3.rgb);
	if (isClass(s4.a, 4.0)) warm = max(warm, s4.rgb);
	bool hasSpark = isClass(s0.a, 3.0) || isClass(s1.a, 3.0) || isClass(s2.a, 3.0)
		|| isClass(s3.a, 3.0) || isClass(s4.a, 3.0);
	bool hasWarm = isClass(s0.a, 4.0) || isClass(s1.a, 4.0) || isClass(s2.a, 4.0)
		|| isClass(s3.a, 4.0) || isClass(s4.a, 4.0);

	vec3 fill;
	vec3 lit = vec3(0.0);
	float code;
	if (hasSpark) {
		// Single-cell · or ✦, never dithered.
		code = WATER_BASE + (h < 0.35 ? 3.0 : 0.0);
		fill = c * 0.5;
		lit = min(spark * 1.1, vec3(1.0));
	} else if (hasWarm) {
		// Warm light: source colour kept, dense glyphs slightly lifted, no dither.
		code = RAMP_N - 1.0 - floor(h * WARM_N);
		fill = mix(c, warm, 0.5) * 0.8;
		lit = min(warm * 1.12 + 0.02, vec3(1.0));
	} else if (isClass(s0.a, 5.0)) {
		// Water: fine source colour with a light lift, scrolling vertical lines on bright falls,
		// flickering sparkles on darker pools. No dither.
		float col = hash(vec2(cell.x, 37.0));
		float tile = 0.0;
		if (L > 0.42) {
			float streak = fract(cell.y * 0.13 + uTime * (0.9 + col * 0.9) + col * 7.0);
			if (streak < 0.65) tile = WATER_BASE + 4.0 + floor(fract(streak * 5.3 + col) * 3.0);
		}
		if (tile == 0.0) {
			float tw = hash(id + floor(uTime * 5.0 + col * 3.0) * 13.0);
			if (tw < 0.22 + L * 0.3) tile = WATER_BASE + floor(hash(id * 1.7 + 3.0) * 4.0);
		}
		code = 128.0 + tile;
		fill = c;
		lit = min(max(c, peak * 0.9) * 1.15 + 0.08, vec3(1.0));
	} else if (isClass(s0.a, 6.0)) {
		// Plant: thin directional glyphs from the local luma gradient. Always glyph regime.
		float l1 = luma(s1.rgb);
		float l2 = luma(s2.rgb);
		float l3 = luma(s3.rgb);
		float l4 = luma(s4.rgb);
		vec2 g = vec2(l2 + l4 - l1 - l3, l3 + l4 - l1 - l2);
		if (length(g) < 0.025) {
			float r = clamp(L / 0.22, 0.0, 1.0);
			code = PLANT_BASE + (r < 0.25 ? 4.0 : r < 0.5 ? 5.0 : r < 0.75 ? 3.0 : 6.0);
		} else {
			vec2 e = vec2(-g.y, g.x);
			code = PLANT_BASE + (abs(e.x) < 0.45 * abs(e.y) ? 0.0 : e.x * e.y > 0.0 ? 1.0 : 2.0);
		}
		float m = max(max(c.r, c.g), c.b);
		fill = c * 0.5;
		lit = hueOf(c) * min(1.0, m * 2.6 + 0.05);
	} else {
		float m = max(max(c.r, c.g), c.b);
		if (h < smoothstep(uDark.x, uDark.y, L)) {
			code = 64.0;
			fill = c;
		} else {
			// Dark: ramp glyph tinted with the source hue over a dimmed cell fill.
			float r = sqrt(clamp((L - 0.015) / (uDark.y - 0.015), 0.0, 1.0));
			code = floor(r * (RAMP_N - 1.0) + 0.5);
			fill = code < 0.5 ? c * 0.85 : c * 0.62;
			lit = hueOf(c) * min(1.0, m * 2.4 + 0.05);
		}
		// Lantern glyph halo: cells 1–2 cells from warm light get a warm glyph even in the dark.
		vec2 hs = vec2(1.5 * size) / uResolution;
		vec4 w1 = texture2D(uScene, centre + vec2(hs.x, 0.0));
		vec4 w2 = texture2D(uScene, centre - vec2(hs.x, 0.0));
		vec4 w3 = texture2D(uScene, centre + vec2(0.0, hs.y));
		vec4 w4 = texture2D(uScene, centre - vec2(0.0, hs.y));
		vec3 halo = vec3(0.0);
		if (isClass(w1.a, 4.0)) halo = max(halo, w1.rgb);
		if (isClass(w2.a, 4.0)) halo = max(halo, w2.rgb);
		if (isClass(w3.a, 4.0)) halo = max(halo, w3.rgb);
		if (isClass(w4.a, 4.0)) halo = max(halo, w4.rgb);
		if (halo != vec3(0.0)) {
			// The halo glyph replaces the cell glyph over the cell's average tone.
			vec3 base = code == 64.0 ? c : mix(fill, lit, 0.2);
			code = floor(RAMP_N * 0.4 + h * 4.0);
			fill = base;
			lit = mix(base, halo * 0.82, 0.9);
		}
	}

	gl_FragColor = slot < 0.5
		? vec4(clamp(fill, 0.0, 1.0), code / 255.0)
		: vec4(clamp(lit, 0.0, 1.0), 1.0);
}
`;

export const PIXEL_FRAGMENT = /* glsl */ `
#define ATLAS_COLS ${ATLAS.cols}.0
#define ATLAS_ROWS ${ATLAS_ROWS}.0
${GRID}
uniform sampler2D uCells;
uniform sampler2D uScene;
uniform sampler2D uAtlas;
uniform float uFogMix;
uniform vec3 uFog;

const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
	3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);

/** Coverage of atlas tile at cell-local f (0..1, y up), with a small UV inset. */
float glyph(float tile, vec2 f) {
	f = clamp(f, 0.06, 0.94);
	float col = mod(tile, ATLAS_COLS);
	float row = floor(tile / ATLAS_COLS);
	return texture2D(uAtlas, vec2((col + f.x) / ATLAS_COLS, (row + 1.0 - f.y) / ATLAS_ROWS)).a;
}

void main() {
	if (uFogMix >= 1.0) {
		gl_FragColor = vec4(uFog, 1.0);
		return;
	}
	vec2 frag = gl_FragCoord.xy;
	// Near band (bottom of the screen) uses smaller cells; both grids tile exactly at the edge.
	bool inNear = frag.y < uNearEdge;
	float size = inNear ? uNearCell : uCell;
	float baseY = inNear ? 0.0 : uNearEdge;
	vec2 local = vec2(frag.x, frag.y - baseY);
	vec2 cell = floor(local / size);
	vec2 f = (local - cell * size) / size;
	ivec2 texel = ivec2(int(cell.x) * 2, int(cell.y + (inNear ? 0.0 : uNearRows)));
	vec4 a = texelFetch(uCells, texel, 0);
	vec3 lit = texelFetch(uCells, texel + ivec2(1, 0), 0).rgb;
	float code = floor(a.a * 255.0 + 0.5);
	vec3 outc;
	if (code == 64.0) {
		// Bright: Bayer 4x4 inside the cell, hue-preserving 7-level quantisation.
		float d = size * 0.25;
		vec2 blk = floor(local / d);
		vec3 sc = texture2D(uScene, (vec2(blk.x * d, baseY + blk.y * d) + 0.5 * d) / uResolution).rgb;
		vec2 q = mod(blk, 4.0);
		float b = (BAYER[int(q.y * 4.0 + q.x)] + 0.5) / 16.0;
		float m = max(max(sc.r, sc.g), sc.b);
		outc = sc / max(m, 1e-4) * min(floor(m * 7.0 + b) / 7.0, 1.0);
	} else if (code >= 128.0) {
		vec3 src = texture2D(uScene, frag / uResolution).rgb;
		float tile = code - 128.0;
		outc = tile == 0.0 ? src * 1.06 : mix(src * 0.95, lit, glyph(tile, f));
	} else {
		outc = code == 0.0 ? a.rgb : mix(a.rgb, lit, glyph(code, f));
	}
	gl_FragColor = vec4(mix(clamp(outc, 0.0, 1.0), uFog, uFogMix), 1.0);
}
`;
