import { CLASS } from '../../ascii/ascii-shaders';

/**
 * Shared figure shading (horse + rider): wrap-lit moon side, cold rim, lanterns, and the
 * glyph reveal (`uReveal` 0 → 1: dithered coverage, darkened at first so the ASCII figure rule
 * draws it as glyphs before it reads as a solid). Expects `albedo`, `vWorld`, `vNormal`,
 * `vDepth` and `uniform float uReveal` in scope; writes class figure.
 */
export const FIGURE_FRAGMENT_BODY = /* glsl */ `
	if (uReveal < 1.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > uReveal * 1.15) discard;
	vec3 n = normalize(vNormal);
	vec3 v = normalize(cameraPosition - vWorld);
	float t = dot(n, normalize(MOON_DIR));
	float lit = smoothstep(-0.3, 0.55, t);
	vec3 col = albedo * (0.08 + 1.0 * lit) * mix(vec3(1.0), MOON_TINT, 0.2);
	float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * smoothstep(-0.2, 0.4, t);
	col += ICE * rim * 0.3 * max(max(albedo.r, albedo.g), albedo.b);
	col += lantern(vWorld, n) * (albedo * 1.2 + 0.02);
	col *= mix(0.3, 1.0, smoothstep(0.55, 1.0, uReveal));
	CLASS_OUT(applyFog(col, vWorld, vDepth), ${CLASS.figure});
`;
