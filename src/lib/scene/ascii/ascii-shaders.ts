import { GRADE_GLSL, glslColor, PALETTE } from '../underworld/palette';
import { ATLAS, ATLAS_ROWS } from './glyph-atlas';

/**
 * GLSL for the ASCII pass and the material-class output used by every scene material.
 *
 * Material class k ∈ 0..7 is stored as k / 7 in the alpha of sceneRT (contract): 7 ground/rock
 * (= clear alpha 1), 6 plant, 5 water, 4 warm light, 3 sparkle, 2 sky/backdrop, 0 figure.
 * Colours are display-space values end to end (contract colour rule): no conversion anywhere.
 *
 * Selective ASCII (Phase 2.5): only rock/ground carries glyph texture; plant, sky and water are
 * the full-resolution scene pixel; water, warm light and sparkles add overlay glyphs.
 * Figure (Phase 3A, the horse and rider): the lit side stays the crisp scene pixel; the shadow
 * side takes a fine (~5.5 px) light-grey glyph texture of its own grid, sparse on the dark cloak.
 *
 * Two passes, both one non-indexed fullscreen triangle:
 *  1. Cell pass → cellRT, one fragment per cell texel. Every cell owns two texels:
 *       A (x = 2·col):     rgb = rock average (rock taps only), a = rock code / 255
 *                          (1..RAMP_N-1 ramp tile, 253 = dark fill without a glyph,
 *                          254 = below the luma floor → pure shadow, 255 = no rock tap)
 *       B (x = 2·col + 1): rgb = overlay colour, a = (kind · 64 + tile) / 255
 *                          kind 0 none, 1 water pixels only, 2 all but warm/figure, 3 all but figure
 *  2. Pixel pass → default framebuffer: the fine sceneRT pixel decides the class, so class edges
 *     stay pixel-crisp; rock pixels read the cell's glyph, overlays draw on top, then the grade.
 *     Fetches: scene (1–2) + two cell texels + one atlas (two on overlay cells).
 */

export const CLASS = {
	figure: 0,
	sky: 2,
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

/**
 * Rock glyph thresholds (raw display luma of the cell's rock average). Below `floor` the cell is
 * pure shadow with no glyph (contrast); glyph presence and density ramp up to `hi`. The floor sits
 * well under the fog colour's luma (≈ 0.064), so fogged rock and dark hut walls keep a sparse dim
 * texture, and it fades out during transitions so the fog frames materialise as glyphs, not black.
 */
export const ROCK = { floor: 0.04, hi: 0.3 } as const;

const GRID = /* glsl */ `
uniform vec2 uResolution;
uniform float uCell;
uniform float uAllGlyph;
`;

const COMMON = /* glsl */ `
#define RAMP_N ${ATLAS.rampN}.0
#define WATER_BASE ${ATLAS.waterBase}.0
#define SPARK_N ${ATLAS.sparkN}.0
#define WARM_N ${ATLAS.warmN}.0
const vec3 SHADOW = ${glslColor(PALETTE.shadow)};
const vec3 ICE = ${glslColor(PALETTE.moon)};

float luma(vec3 c) {
	return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float classOf(float a) {
	return floor(a * 7.0 + 0.5);
}
`;

export const CELL_FRAGMENT = /* glsl */ `
${GRID}
${COMMON}
uniform sampler2D uScene;
uniform float uTime;
uniform vec2 uRock;
uniform vec3 uMossTiles;

float hash(vec2 p) {
	return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec4 tap(vec2 canvasPx) {
	vec2 size = vec2(textureSize(uScene, 0));
	ivec2 st = ivec2(clamp(floor(canvasPx / uResolution * size), vec2(0.0), size - 1.0));
	return texelFetch(uScene, st, 0);
}

void main() {
	vec2 px = floor(gl_FragCoord.xy);
	float slot = px.x - 2.0 * floor(px.x * 0.5);
	vec2 cell = vec2(floor(px.x * 0.5), px.y);
	vec2 centre = (cell + 0.5) * uCell;
	float q = 0.25 * uCell;
	float h = hash(cell);

	vec4 s[5];
	s[0] = tap(centre);
	s[1] = tap(centre + vec2(-q, -q));
	s[2] = tap(centre + vec2(q, -q));
	s[3] = tap(centre + vec2(-q, q));
	s[4] = tap(centre + vec2(q, q));

	// Rock average over rock taps only (every class joins as the transition turns all to glyphs).
	vec3 rock = vec3(0.0);
	vec3 rockPeak = vec3(0.0);
	float rockW = 0.0;
	vec3 water = vec3(0.0);
	vec3 waterPeak = vec3(0.0);
	float waterN = 0.0;
	vec3 spark = vec3(0.0);
	vec3 warm = vec3(0.0);
	for (int i = 0; i < 5; i++) {
		float k = classOf(s[i].a);
		float w = k == 7.0 ? 1.0 : uAllGlyph;
		rock += s[i].rgb * w;
		rockW += w;
		if (w > 0.0) rockPeak = max(rockPeak, s[i].rgb);
		if (k == 5.0) {
			water += s[i].rgb;
			waterPeak = max(waterPeak, s[i].rgb);
			waterN += 1.0;
		}
		if (k == 3.0) spark = max(spark, s[i].rgb + 0.001);
		if (k == 4.0) warm = max(warm, s[i].rgb + 0.001);
	}

	// A: rock code. Glyph presence, density and brightness follow luma, boosted on ridges (a
	// bright tap in the cell); dim cells keep only some glyphs, the rest stay dark fill.
	float code = 255.0;
	if (rockW > 0.0) {
		rock /= rockW;
		float L = luma(rock);
		// The floor eases off in transitions so fogged frames materialise as glyphs, not black.
		float floorL = uRock.x * (1.0 - uAllGlyph);
		float r = clamp((L - floorL) / (uRock.y - floorL), 0.0, 1.0);
		// Rim: a much brighter tap inside the cell (lit ridge edge).
		float ridge = clamp((luma(rockPeak) - L) * 4.0, 0.0, 1.0);
		// Flat brightness (mist or glow over rock) only reaches mid letters; the dense tiles need a
		// real ridge (local contrast).
		float lvl = max(r * 0.62, ridge);
		float moss = step(0.025, rock.g - max(rock.r, rock.b));
		if (L < floorL) {
			code = 254.0;
		} else if (hash(cell * 1.31 + 5.0) > 0.35 + 0.6 * smoothstep(0.0, 0.15, lvl) + uAllGlyph) {
			// Rock body cells: 85–95 % carry a glyph; fogged cells just above the floor fewer.
			code = 253.0;
		} else if (moss > 0.5) {
			// Mossy rock: the reference's green @ 0 o clusters.
			float m = floor(hash(cell * 2.7 + 1.0) * 3.0);
			code = m < 0.5 ? uMossTiles.x : m < 1.5 ? uMossTiles.y : uMossTiles.z;
		} else {
			// Glyph follows luma through the coverage-sorted ramp: thin . ' \` : - only near the
			// floor, readable letters on the body, * % # @ 8 on bright ridges; jittered per cell
			// so neighbours differ.
			float j = (hash(cell * 0.73 + 9.0) - 0.5) * 5.0;
			code = clamp(floor(1.0 + (0.3 + 0.8 * lvl) * (RAMP_N - 2.0) + j), 1.0, RAMP_N - 1.0);
		}
	}

	// B: overlay. Sparkle > warm (in the cell or a halo 1.5 cells away) > water.
	float kind = 0.0;
	float tile = 0.0;
	vec3 over = vec3(0.0);
	vec3 halo = vec3(0.0);
	if (warm == vec3(0.0) && spark == vec3(0.0)) {
		float d = 1.5 * uCell;
		vec4 w1 = tap(centre + vec2(d, 0.0));
		vec4 w2 = tap(centre - vec2(d, 0.0));
		vec4 w3 = tap(centre + vec2(0.0, d));
		vec4 w4 = tap(centre - vec2(0.0, d));
		if (classOf(w1.a) == 4.0) halo = max(halo, w1.rgb);
		if (classOf(w2.a) == 4.0) halo = max(halo, w2.rgb);
		if (classOf(w3.a) == 4.0) halo = max(halo, w3.rgb);
		if (classOf(w4.a) == 4.0) halo = max(halo, w4.rgb);
	}
	if (spark != vec3(0.0)) {
		// A single ✦ or · in ice-blue / white.
		kind = 3.0;
		tile = WATER_BASE + (h < 0.35 ? 3.0 : 0.0);
		over = min(mix(spark, ICE, 0.35) * 1.2 + 0.05, vec3(1.0));
	} else if (warm != vec3(0.0) || halo != vec3(0.0)) {
		// Warm glyph halo on everything around the light (the light itself keeps its colour).
		kind = 2.0;
		tile = RAMP_N - 1.0 - floor(h * WARM_N);
		over = warm != vec3(0.0) ? warm * 0.9 : halo * 0.72;
	} else if (waterN > 0.0) {
		water /= waterN;
		float L = luma(water);
		float col = hash(vec2(cell.x, 37.0));
		if (L > 0.5) {
			// Bright fall: vertical streaks scrolling down per column.
			float streak = fract(cell.y * 0.13 + uTime * (0.9 + col * 0.9) + col * 7.0);
			if (streak < 0.6) tile = WATER_BASE + SPARK_N + floor(fract(streak * 5.3 + col) * 3.0);
		}
		if (tile == 0.0) {
			// Spray and foam twinkle with sparkle glyphs; dark water only rarely.
			float tw = hash(cell + floor(uTime * 5.0 + col * 3.0) * 13.0);
			float chance = L < 0.22 ? 0.012 : 0.06 + (L - 0.22) * 0.9;
			if (tw < chance) tile = WATER_BASE + floor(hash(cell * 1.7 + 3.0) * SPARK_N);
		}
		if (tile > 0.0) kind = 1.0;
		over = min(mix(max(water, waterPeak * 0.9), ICE, 0.4) * 1.25 + 0.1, vec3(1.0));
	}

	gl_FragColor = slot < 0.5
		? vec4(clamp(rock, 0.0, 1.0), code / 255.0)
		: vec4(clamp(over, 0.0, 1.0), (kind * 64.0 + tile) / 255.0);
}
`;

export const PIXEL_FRAGMENT = /* glsl */ `
#define ATLAS_COLS ${ATLAS.cols}.0
#define ATLAS_ROWS ${ATLAS_ROWS}.0
${GRID}
${COMMON}
${GRADE_GLSL}
uniform sampler2D uCells;
uniform sampler2D uScene;
uniform sampler2D uAtlas;
uniform float uFogMix;
uniform vec3 uFog;
uniform float uFullRes;
uniform float uFigureCell;

/** Coverage of atlas tile at cell-local f (0..1, y up), with a small UV inset. */
float glyph(float tile, vec2 f) {
	f = clamp(f, 0.06, 0.94);
	float col = mod(tile, ATLAS_COLS);
	float row = floor(tile / ATLAS_COLS);
	return texture2D(uAtlas, vec2((col + f.x) / ATLAS_COLS, (row + 1.0 - f.y) / ATLAS_ROWS)).a;
}

/** Rock look for a cell: dark fill, glyph from dim (shadow) to silver/ice (lit ridges). */
vec3 rockColor(vec4 a, vec3 src, vec2 f) {
	float code = floor(a.a * 255.0 + 0.5);
	if (code > 254.5) return src;
	if (code > 253.5) return SHADOW;
	// Dark rock sinks to a dark fill; bright flat areas (mist, glow) keep most of their soft tone.
	float bright = smoothstep(0.12, 0.4, luma(src));
	vec3 fill = mix(SHADOW, src, mix(0.3, 0.85, bright));
	if (code > 252.5) return fill;
	// Glyph colour: readable blue-grey / silver on the body (luma ≈ 0.18–0.3); the dense tiles,
	// which the cell pass gives to bright ridges, reach silver / ice (≈ 0.5–0.85). Mossy cells
	// keep their green hue at about the source brightness.
	float L = luma(a.rgb);
	float tr = clamp((code - 1.0) / (RAMP_N - 2.0), 0.0, 1.0);
	float moss = step(0.025, a.g - max(a.r, a.b));
	vec3 hue = mix(vec3(0.62, 0.72, 0.9), a.rgb / max(max(max(a.r, a.g), a.b), 1e-4), moss);
	hue /= max(luma(hue), 1e-3);
	float ridge = smoothstep(0.75, 1.0, tr) * (1.0 - moss);
	float body = mix(0.1, 0.18, smoothstep(0.04, 0.08, L)) + 0.12 * smoothstep(0.08, 0.25, L);
	float glyphL = mix(body, mix(0.5, 0.85, smoothstep(0.1, 0.35, L)), ridge);
	vec3 lit = mix(hue * glyphL, hue * L * 1.4, moss);
	lit = mix(lit, ICE * min(luma(lit) / 0.89, 1.0), ridge * 0.6);
	return mix(fill, min(lit, vec3(1.0)), glyph(code, f));
}

/** Figure class: crisp where lit, fine grey glyphs on the shadow side (own small grid). */
vec3 figureColor(vec3 src, vec2 frag) {
	float L = luma(src);
	float shade = 1.0 - smoothstep(0.2, 0.46, L);
	if (shade <= 0.0) return src;
	vec2 c = floor(frag / uFigureCell);
	vec2 f = frag / uFigureCell - c;
	float h = fract(52.9829189 * fract(dot(c, vec2(0.06711056, 0.00583715))));
	// Dense on the horse's shadow side, sparse on the near-black cloak.
	float present = L < 0.07 ? step(h, 0.4) : 1.0;
	float level = 0.18 + 0.55 * clamp(L / 0.46, 0.0, 1.0) + (h - 0.5) * 0.25;
	float tile = clamp(floor(1.0 + level * (RAMP_N - 2.0)), 1.0, RAMP_N - 1.0);
	vec3 ink = mix(vec3(0.24, 0.27, 0.32), vec3(0.62, 0.68, 0.78), smoothstep(0.04, 0.4, L));
	vec3 g = mix(mix(SHADOW, src, 0.35), ink, glyph(tile, f) * present);
	return mix(src, g, shade);
}

void main() {
	if (uFogMix >= 1.0) {
		gl_FragColor = vec4(uFog, 1.0);
		return;
	}
	vec2 frag = gl_FragCoord.xy;
	vec2 size = vec2(textureSize(uScene, 0));
	vec4 s = texelFetch(uScene, ivec2(min(floor(frag / uResolution * size), size - 1.0)), 0);
	// Below full resolution the colour is upscaled bilinearly; the class stays nearest.
	vec3 src = uFullRes > 0.5 ? s.rgb : texture2D(uScene, frag / uResolution).rgb;
	float k = classOf(s.a);

	vec2 cell = floor(frag / uCell);
	vec2 f = frag / uCell - cell;
	ivec2 texel = ivec2(int(cell.x) * 2, int(cell.y));
	vec4 a = texelFetch(uCells, texel, 0);
	vec4 b = texelFetch(uCells, texel + ivec2(1, 0), 0);

	vec3 outc = src;
	if (k == 7.0) {
		outc = rockColor(a, src, f);
	} else if (k == 0.0) {
		outc = figureColor(src, frag);
	} else {
		if (k == 3.0) outc = min(src * 1.25, vec3(1.0));
		// Transitions: every class materialises out of the rock glyphs as the cells grow.
		if (uAllGlyph > 0.0 && k != 0.0) outc = mix(outc, rockColor(a, src, f), uAllGlyph);
	}

	float ov = floor(b.a * 255.0 + 0.5);
	float kind = floor(ov / 64.0);
	bool applies = kind == 1.0 ? k == 5.0 : kind == 2.0 ? (k != 4.0 && k != 0.0) : (kind == 3.0 && k != 0.0);
	if (applies) {
		float strength = kind == 1.0 ? 0.9 : kind == 2.0 ? 0.85 : 1.0;
		outc = mix(outc, b.rgb, glyph(ov - kind * 64.0, f) * strength);
	}

	outc = clamp(outc, 0.0, 1.0);
	// Lanterns and the figure keep their colour; everything else is pulled to the palette.
	if (k != 0.0 && k != 4.0) outc = gradeColor(outc);
	gl_FragColor = vec4(mix(outc, uFog, uFogMix), 1.0);
}
`;
