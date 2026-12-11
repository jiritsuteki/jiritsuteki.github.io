import {
	DataTexture,
	DoubleSide,
	Mesh,
	PlaneGeometry,
	RGBAFormat,
	type Texture,
	type Vector3
} from 'three';
import { CLASS } from '../ascii/ascii-shaders';
import { ATLAS, ATLAS_ROWS } from '../ascii/glyph-atlas';
import { valleyMaterial, type ValleyPart, type ValleyUniforms } from './materials';
import { glslColor, PALETTE } from './palette';

/**
 * A seal of glyph rings (Phase 3B, reusable): one quad whose shader samples the ASCII glyph
 * atlas directly, so it reads as ASCII without depending on the pass's class rules (it writes
 * the sky class, which the pass leaves as it is). Two or three concentric rings of glyphs turn
 * slowly in opposite directions, pale ice-blue/silver over a dark fog disc; now and then a glyph
 * flickers. `intensity` brightens it and `update`'s proximity speeds it up. Under reduced motion
 * the rings stand still with a steady faint glow.
 *
 * The Sealed Gate stands one upright in its mouth; Phase 3C can lay one flat under the rider's
 * feet (`orientation: 'horizontal'`) for the cursed-ground swirl.
 */

export interface SealOptions {
	centre: Vector3;
	radius: number;
	orientation: 'vertical' | 'horizontal';
	/** Yaw of a vertical seal (its face normal = local +z turned by `angle`). */
	angle?: number;
	rings: 2 | 3;
	/** Base brightness 0..1. */
	intensity?: number;
}

export interface Seal extends ValleyPart {
	/** proximity 0..1 (e.g. the gate's): brighter and faster as it rises. */
	update(dt: number, proximity: number, reduced: boolean): void;
}

const VERTEX = /* glsl */ `
varying vec2 vQ;
varying vec3 vWorld;
varying float vDepth;
void main() {
	vQ = uv * 2.0 - 1.0;
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

/** Glyph tiles used: past the sparse ramp glyphs, through the water glyphs. */
const FIRST = 6;

const FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uSpin;
uniform float uGlow;
uniform float uRings;
varying vec2 vQ;
varying vec3 vWorld;
varying float vDepth;
const float COLS = ${ATLAS.cols.toFixed(1)};
const float ROWS = ${ATLAS_ROWS.toFixed(1)};
const float FIRST = ${FIRST.toFixed(1)};
const float SPAN = ${(ATLAS.count - FIRST).toFixed(1)};
const vec3 ICE_SEAL = ${glslColor(PALETTE.moon)};
const vec3 SILVER = vec3(0.62, 0.68, 0.76);

float sealHash(float n) {
	return fract(sin(n * 12.9898 + 4.1414) * 43758.5453);
}

float sealGlyph(float tile, vec2 f) {
	f = clamp(f, 0.06, 0.94);
	float col = mod(tile, COLS);
	float row = floor(tile / COLS);
	return texture2D(uAtlas, vec2((col + f.x) / COLS, (row + 1.0 - f.y) / ROWS)).a;
}

void main() {
	float r = length(vQ);
	if (r > 1.0) discard;
	float a = atan(vQ.y, vQ.x) / 6.2832 + 0.5;
	float ink = 0.0;
	for (int i = 0; i < 3; i++) {
		float fi = float(i);
		if (fi >= uRings) break;
		float R = 0.84 - fi * 0.27;
		float W = 0.2 - fi * 0.025;
		float across = (r - R) / W + 0.5;
		if (across < 0.0 || across > 1.0) continue;
		// About square cells round the ring; odd rings turn the other way.
		float n = floor(6.2832 * R / W);
		float dir = mod(fi, 2.0) < 0.5 ? 1.0 : -1.0;
		float u = fract(a + dir * uSpin * (1.0 - 0.22 * fi));
		float cell = floor(u * n);
		float h = sealHash(cell + fi * 37.0);
		float tile = FIRST + floor(h * SPAN);
		// Now and then a glyph flickers to another and back.
		float flick = step(0.94, sealHash(cell * 3.1 + fi + floor(uTime * 1.5 + h * 7.0)));
		tile = flick > 0.5 ? FIRST + floor(sealHash(cell + floor(uTime * 8.0)) * SPAN) : tile;
		float g = sealGlyph(tile, vec2(fract(u * n), across));
		ink = max(ink, g * (0.7 + 0.3 * h) * (1.0 - 0.45 * flick));
	}
	// Dark fog disc behind the rings (what lies beyond), a faint cold rim and glow.
	vec3 base = mix(uFogColor * 0.5, uFogColor * 1.1, smoothstep(0.15, 1.0, r));
	base += ICE_SEAL * 0.05 * uGlow * smoothstep(0.85, 1.0, r);
	vec3 col = mix(base, mix(SILVER, ICE_SEAL, r * 0.8) * (0.55 + 0.6 * uGlow), ink);
	col = mix(col, uFogColor, fogAmount(vDepth) * 0.4);
	CLASS_OUT(col, ${CLASS.sky});
}
`;

/** A 1×1 opaque texel: without the ASCII pass (dev `?ascii=off`) the ring cells draw solid. */
function solidTexel() {
	const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
	t.needsUpdate = true;
	return t;
}

export function createSeal(
	uniforms: ValleyUniforms,
	atlas: Texture | null,
	options: SealOptions
): Seal {
	const own = atlas ? null : solidTexel();
	const spin = { value: 0 };
	const base = options.intensity ?? 0.45;
	const glow = { value: base };
	const geometry = new PlaneGeometry(options.radius * 2, options.radius * 2);
	if (options.orientation === 'horizontal') geometry.rotateX(-Math.PI / 2);
	else geometry.rotateY(options.angle ?? 0);
	geometry.translate(options.centre.x, options.centre.y, options.centre.z);
	const material = valleyMaterial(uniforms, {
		vertexShader: VERTEX,
		fragmentShader: FRAGMENT,
		side: DoubleSide,
		uniforms: {
			uAtlas: { value: atlas ?? own },
			uSpin: spin,
			uGlow: glow,
			uRings: { value: options.rings }
		}
	});
	const mesh = new Mesh(geometry, material);
	return {
		meshes: [mesh],
		update(dt, proximity, reduced) {
			if (reduced) {
				glow.value = base;
				return;
			}
			// Turns per second (a full turn = 1): slow at rest, quicker as the visitor nears.
			spin.value = (spin.value + dt * (0.012 + 0.05 * proximity)) % 1000;
			glow.value = base + (1 - base) * proximity;
		},
		dispose() {
			own?.dispose();
		}
	};
}
