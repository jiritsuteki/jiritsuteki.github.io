import { CanvasTexture, ClampToEdgeWrapping, LinearFilter } from 'three';
import fontUrl from '@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2?url';

/**
 * Glyph atlas for the ASCII pass. DM Mono is self-hosted from @fontsource/dm-mono and
 * registered under its own family name, so the site's CDN font setup is never touched. If the
 * font has not loaded after 1.5 s the atlas is drawn with the generic monospace instead.
 *
 * Layout: one row-major grid of square tiles, flipY off (v = 0 is the canvas top).
 *   tiles [0, RAMP_N)            the luminance ramp, sorted by measured pixel coverage
 *   tiles [WATER_BASE, +7)       water: sparkles · + * ✦, then vertical | : !
 *   tiles [PLANT_BASE, +7)       plant: | / \ ' , ; "
 * Warm light uses the densest ramp tiles (the last WARM_N of the ramp).
 */

const ATLAS_FAMILY = 'Ozerk Atlas Mono';
const FONT_TIMEOUT = 1500;

/** The user's ramp; the leading space is the empty glyph. Sorted at runtime by coverage. */
export const RAMP = ' .:-=+*#%@cwoxeu80B';
export const WATER_GLYPHS = ['·', '+', '*', '✦', '|', ':', '!'] as const;
export const PLANT_GLYPHS = ['|', '/', '\\', "'", ',', ';', '"'] as const;
/** Glyphs drawn with canvas paths (not in DM Mono's Latin subset). */
const PATH_GLYPHS = new Set(['✦']);

export const ATLAS = {
	rampN: RAMP.length,
	waterBase: RAMP.length,
	plantBase: RAMP.length + WATER_GLYPHS.length,
	warmN: 6,
	count: RAMP.length + WATER_GLYPHS.length + PLANT_GLYPHS.length,
	cols: 8
} as const;
export const ATLAS_ROWS = Math.ceil(ATLAS.count / ATLAS.cols);

export interface GlyphAtlas {
	readonly texture: CanvasTexture;
	/** Ramp glyphs in tile order (ascending coverage). */
	readonly ramp: string[];
	/** Coverage 0..1 per ramp tile, same order. */
	readonly coverage: number[];
	/** True when DM Mono loaded; false when the generic monospace fallback was used. */
	readonly dmMono: boolean;
	/** Redraws the canvas and re-uploads (WebGL context restore). */
	restore(): void;
	dispose(): void;
}

let fontPromise: Promise<boolean> | null = null;

/** Loads DM Mono once per page under the atlas-only family; resolves false on timeout/error. */
function loadAtlasFont(): Promise<boolean> {
	if (fontPromise) return fontPromise;
	fontPromise = (async () => {
		if (typeof FontFace === 'undefined') return false;
		try {
			const face = new FontFace(ATLAS_FAMILY, `url(${fontUrl}) format('woff2')`, {
				weight: '400',
				style: 'normal'
			});
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<null>((resolve) => {
				timer = setTimeout(() => resolve(null), FONT_TIMEOUT);
			});
			const loaded = await Promise.race([face.load(), timeout]);
			clearTimeout(timer);
			if (!loaded) return false;
			document.fonts.add(loaded);
			return true;
		} catch {
			return false;
		}
	})();
	// A timeout must not stick: the next layer build may try the (now cached) font again.
	void fontPromise.then((ok) => {
		if (!ok) fontPromise = null;
	});
	return fontPromise;
}

/** Four-pointed star centred in the tile (U+2726 is not in DM Mono's Latin subset). */
function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
	const inner = r * 0.28;
	ctx.beginPath();
	for (let i = 0; i < 8; i++) {
		const a = (i * Math.PI) / 4 - Math.PI / 2;
		const radius = i % 2 === 0 ? r : inner;
		ctx.lineTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
	}
	ctx.closePath();
	ctx.fill();
}

function drawGlyph(
	ctx: CanvasRenderingContext2D,
	glyph: string,
	x: number,
	y: number,
	tile: number
) {
	const cx = x + tile / 2;
	const cy = y + tile / 2;
	if (PATH_GLYPHS.has(glyph)) {
		drawStar(ctx, cx, cy, tile * 0.36);
		return;
	}
	ctx.fillText(glyph, cx, cy);
}

/** Fraction of the tile covered by the glyph (alpha-weighted). */
function measure(ctx: CanvasRenderingContext2D, glyph: string, tile: number): number {
	ctx.clearRect(0, 0, tile, tile);
	drawGlyph(ctx, glyph, 0, 0, tile);
	const data = ctx.getImageData(0, 0, tile, tile).data;
	let sum = 0;
	for (let i = 3; i < data.length; i += 4) sum += data[i];
	return sum / (255 * tile * tile);
}

/**
 * Builds the atlas. `tile` is the tile edge in texels: keep it close to (≈1.5–2.5×) the
 * on-screen cell so linear minification without mipmaps stays clean.
 */
export async function createGlyphAtlas(options: { tile?: number } = {}): Promise<GlyphAtlas> {
	const tile = options.tile ?? 24;
	const dmMono = await loadAtlasFont();
	const family = dmMono ? `"${ATLAS_FAMILY}", monospace` : 'monospace';
	const canvas = document.createElement('canvas');
	canvas.width = ATLAS.cols * tile;
	canvas.height = ATLAS_ROWS * tile;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) throw new Error('2d canvas unavailable');

	const setup = () => {
		ctx.font = `400 ${Math.round(tile * 0.78)}px ${family}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = '#fff';
	};

	// Measure every ramp glyph, then sort ascending (stable) so the ramp is truly monotonic.
	setup();
	const measured = [...RAMP].map((glyph, i) => ({
		glyph,
		i,
		coverage: glyph === ' ' ? 0 : measure(ctx, glyph, tile)
	}));
	measured.sort((a, b) => a.coverage - b.coverage || a.i - b.i);
	const ramp = measured.map((entry) => entry.glyph);
	const coverage = measured.map((entry) => entry.coverage);
	const tiles = [...ramp, ...WATER_GLYPHS, ...PLANT_GLYPHS];

	const paint = () => {
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		setup();
		tiles.forEach((glyph, i) => {
			const x = (i % ATLAS.cols) * tile;
			const y = Math.floor(i / ATLAS.cols) * tile;
			drawGlyph(ctx, glyph, x, y, tile);
		});
	};
	paint();

	const texture = new CanvasTexture(canvas);
	texture.flipY = false;
	texture.generateMipmaps = false;
	texture.minFilter = LinearFilter;
	texture.magFilter = LinearFilter;
	texture.wrapS = ClampToEdgeWrapping;
	texture.wrapT = ClampToEdgeWrapping;
	texture.needsUpdate = true;

	return {
		texture,
		ramp,
		coverage,
		dmMono,
		restore() {
			paint();
			texture.needsUpdate = true;
		},
		dispose() {
			texture.dispose();
			canvas.width = 0;
			canvas.height = 0;
		}
	};
}
