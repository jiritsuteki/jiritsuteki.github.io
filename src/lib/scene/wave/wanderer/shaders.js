// @ts-nocheck
import { NU, NV } from './cloth.js';
import { NODES } from './hair.js';

/** How the wanderer is painted. Everything takes the same few lights from the place it stands in. */

const LIGHT = /* glsl */ `
uniform vec3 uKey, uKeyCol, uFill, uRim;
uniform sampler2D uGrain;
uniform float uFade;
/** Two soft steps, like a wash of ink: lit, half, shade. */
float wash(float l) { return 0.42 * smoothstep(-0.10, 0.18, l) + 0.58 * smoothstep(0.28, 0.72, l); }
vec3 paint(vec3 albedo, vec3 n, vec3 v, float ao, float edge) {
	float l = dot(n, uKey), lit = mix(wash(l), max(l, 0.0), 0.35);
	vec3 c = albedo * (uFill * (0.55 + 0.45 * n.y) * 1.6 * ao + uKeyCol * lit * mix(1.0, ao, 0.55));
	float r = pow(1.0 - max(dot(n, v), 0.0), 3.2);
	return c + uRim * r * edge * smoothstep(-0.45, 0.75, l) * ao;
}`;
const PLACE = /* glsl */ `
uniform float uFlip, uNear;
/** uFlip -1: the image in the water. uNear: its own thin slice of depth, so the floor never hides it. */
vec4 near(vec4 c) { if (uNear > 0.0) c.z = (c.z / c.w * 0.0004 - 1.0 + uNear * 0.001) * c.w; return c; }
vec4 place(vec3 w) { return near(projectionMatrix * viewMatrix * vec4(w, 1.0)); }`;
const CURVE = /* glsl */ `
vec4 cr(float t) { float a = t * t, b = a * t; return 0.5 * vec4(-b + 2.0 * a - t, 3.0 * b - 5.0 * a + 2.0, -3.0 * b + 4.0 * a + t, b - a); }
vec4 crd(float t) { float a = t * t; return 0.5 * vec4(-3.0 * a + 4.0 * t - 1.0, 9.0 * a - 10.0 * t, -9.0 * a + 8.0 * t + 1.0, 3.0 * a - 2.0 * t); }`;

const PALE = /* glsl */ `
vec3 pale(vec3 c, vec3 n, float ao) {
	float l = dot(n, uKey), w = wash(l + 0.12); vec3 shade = c * vec3(0.80, 0.80, 0.93) * (uFill * 2.1 * (0.8 + 0.2 * n.y) + uKeyCol * 0.16), lit = c * (uFill * 1.1 + uKeyCol * 0.80);
	return mix(shade, lit, w * mix(1.0, ao, 0.4)) * mix(1.0, ao, 0.35);
}`;

export const BODY_V = /* glsl */ `
#include <skinning_pars_vertex>
attribute float aMat, aAo; varying vec3 vN, vW, vB; varying float vMat, vAo; uniform vec4 uJawA, uJawB;
${PLACE}
void main() {
	#include <skinbase_vertex>
	vec3 transformed = position; vec3 objectNormal = normal;
	#include <skinnormal_vertex>
	#include <skinning_vertex>
	vec4 w = modelMatrix * vec4(transformed, 1.0); vN = normalize(mat3(modelMatrix) * objectNormal);
	if (aMat > 3.5) { // the collar is soft: the jaw presses it outward, layer by layer
		vec3 ab = uJawB.xyz - uJawA.xyz, ap = w.xyz - uJawA.xyz; float k = clamp(dot(ap, ab) / dot(ab, ab), 0.0, 1.0), r = mix(uJawA.w, uJawB.w, k), wide = 0.045; vec3 o = ap - ab * k; float d = length(o);
		if (d < r + wide) w.xyz += o / max(d, 1e-4) * (r + wide * d / (r + wide) - d);
	}
	w.y *= uFlip; vN.y *= uFlip;
	vW = w.xyz; vB = position; vMat = aMat; vAo = aAo; gl_Position = place(w.xyz);
}`;
export const BODY_F = /* glsl */ `
varying vec3 vN, vW, vB; varying float vMat, vAo; uniform sampler2D uFace; uniform float uBlink, uHeadY, uFlip;
${LIGHT}${PALE}
void main() {
	vec3 v = normalize(cameraPosition - vW), n = normalize(vN); if (gl_FrontFacing != (uFlip > 0.0)) n = -n; // the image in the water is turned inside out
	float m = floor(vMat + 0.5), ao = vAo * vAo; vec3 col;
	if (m == 1.0 && vB.y < 0.80 + 0.03 * sin(vB.x * 60.0) + 0.02 * sin(vB.x * 141.0)) discard; // a short, torn jacket
	float g = texture2D(uGrain, vB.xy * 5.0 + vB.z * 3.0).r, g2 = texture2D(uGrain, vB.xy * 22.0 + vB.zz * 17.0).g;
	if (m < 0.5) {
		vec3 skin = vec3(0.93, 0.845, 0.835);
		vec2 f = vec2(vB.x / 0.20 + 0.5, (vB.y - uHeadY + 0.02) / 0.25);
		float front = smoothstep(0.028, 0.050, vB.z) * step(uHeadY - 0.02, vB.y);
		// The face keeps a flat, drawn light: small folds of the mesh must not dirty it.
		vec3 fn = normalize(mix(n, normalize(vec3(n.x, n.y * 0.4, n.z)), 0.5 * front));
		// Under the hair the scalp is hair too, and the fringe leaves its shade on the brow.
		vec3 h = vec3(vB.x, vB.y - uHeadY, vB.z); float line = 0.172 - 0.10 * smoothstep(0.066, 0.040, h.z) + 0.02 * smoothstep(0.03, 0.07, abs(h.x)), scalp = smoothstep(line - 0.004, line + 0.004, h.y) * step(0.02, h.y);
		col = pale(skin, fn, mix(ao, max(ao, 0.9), front)); col += skin * vec3(1.0, 0.42, 0.40) * 0.045 * smoothstep(0.35, 0.0, abs(dot(fn, uKey) - 0.06)) * uKeyCol;
		col *= mix(vec3(1.0), vec3(0.74, 0.71, 0.82), front * smoothstep(0.118, 0.138, h.y));
		col *= mix(vec3(1.0), vec3(0.62, 0.58, 0.68), (1.0 - front) * smoothstep(0.02, -0.04, h.y) * step(-0.12, h.y) * step(abs(h.x), 0.1)); // neck, under the jaw
		col = mix(col, pale(vec3(0.76, 0.77, 0.87), n, 1.0), scalp);
		if (front > 0.0) {
			vec4 a = texture2D(uFace, vec2(f.x * 0.5, f.y)), b = texture2D(uFace, vec2(f.x * 0.5 + 0.5, f.y)), t = mix(a, b, smoothstep(0.35, 0.65, uBlink));
			vec3 ink = t.rgb / max(t.a, 0.001); ink *= ink;
			vec3 lit = ink * (uFill * 1.6 + uKeyCol * (0.35 + 0.45 * wash(dot(fn, uKey))));
			col = mix(col, lit, t.a * front * (1.0 - scalp));
		}
	} else {
		bool boot = m > 2.5 && m < 3.5;
		vec3 c = m < 1.5 ? vec3(0.020, 0.020, 0.025) : m < 2.5 ? vec3(0.030, 0.030, 0.036) : boot ? vec3(0.027, 0.024, 0.023) : vec3(0.013, 0.013, 0.017);
		c *= (0.70 + 0.55 * g) * (0.88 + 0.24 * g2);
		// Worn where the cloth stands out, dust toward the boots.
		c += vec3(0.018, 0.017, 0.017) * smoothstep(0.80, 1.0, vAo) * g * (boot ? 1.5 : 0.8);
		c = mix(c, vec3(0.10, 0.098, 0.10), 0.35 * smoothstep(0.16, 0.0, vB.y) * g2);
		vec3 nn = normalize(n + (vec3(g2, texture2D(uGrain, vB.yz * 21.0).ba) - 0.5) * 0.16);
		col = paint(c, nn, v, ao, boot ? 0.35 : 0.8);
		if (boot) col += uKeyCol * 0.10 * pow(max(dot(nn, normalize(uKey + v)), 0.0), 24.0) * ao * smoothstep(0.0, 0.35, dot(nn, uKey)) * smoothstep(0.2, 1.4, length(uKey + v)); // no shine when the light stands behind
	}
	gl_FragColor = vec4(col, uFade);
}`;
export const CLOAK_V = /* glsl */ `
uniform highp sampler2D uCloth; varying vec3 vN, vW, vU; varying vec2 vUv;
${PLACE}${CURVE}
void main() {
	vec2 g = uv * vec2(${NU - 1}.0, ${NV - 1}.0); ivec2 i = ivec2(min(floor(g), vec2(${NU - 2}.0, ${NV - 2}.0))); vec2 f = g - vec2(i);
	vec4 a = cr(f.x), b = cr(f.y), da = crd(f.x), db = crd(f.y); vec3 p = vec3(0.0), pu = vec3(0.0), pv = vec3(0.0);
	for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec3 q = texelFetch(uCloth, clamp(i + ivec2(x - 1, y - 1), ivec2(0), ivec2(${NU - 1}, ${NV - 1})), 0).xyz; p += q * a[x] * b[y]; pu += q * da[x] * b[y]; pv += q * a[x] * db[y]; }
	vN = normalize(cross(pv, pu)); vU = normalize(pu); vU.y *= uFlip; p.y *= uFlip; vN.y *= uFlip; vW = p; vUv = uv; gl_Position = place(p + normalize(cameraPosition - p) * 0.028 * smoothstep(0.03, 0.14, uv.y)); // a little nearer in depth only: what rests against the cloth from behind never shows through it
}`;
export const CLOAK_F = /* glsl */ `
varying vec3 vN, vW, vU; varying vec2 vUv; uniform sampler2D uMask; uniform float uTime, uStars;
${LIGHT}
float h2(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
void main() {
	if (texture2D(uMask, vUv).r < 0.5) discard;
	vec3 v = normalize(cameraPosition - vW), n = normalize(vN); bool inside = dot(n, v) < 0.0; if (inside) n = -n;
	float g = texture2D(uGrain, vUv * vec2(2.0, 1.4)).r, weave = texture2D(uGrain, vUv * vec2(26.0, 9.0)).g, streak = texture2D(uGrain, vUv * vec2(9.0, 0.7)).b;
	vec3 c = vec3(0.0135, 0.0135, 0.0175) * (0.65 + 0.7 * g) * (0.8 + 0.4 * weave);
	c = mix(c, vec3(0.060, 0.060, 0.072), 0.6 * smoothstep(0.55, 1.0, vUv.y) * smoothstep(0.35, 0.75, streak)); // washed out toward the hem, like ink running thin
	n = normalize(n + (vec3(weave, streak, texture2D(uGrain, vUv * vec2(24.0, 10.0) + 0.4).a) - 0.5) * 0.22);
	// Folds finer than the cloth's own grid: soft ridges that start at the gathered neck and fan out.
	vec2 q0 = vec2(vUv.x * 5.5, vUv.y * 0.16); float e0 = 0.016, f0 = texture2D(uGrain, q0).r, f1 = texture2D(uGrain, q0 + vec2(e0, 0.0)).r, f2 = texture2D(uGrain, q0 * vec2(2.3, 1.5) + 0.37).g, f3 = texture2D(uGrain, q0 * vec2(2.3, 1.5) + vec2(0.37 + e0, 0.37)).g;
	n = normalize(n + normalize(vU) * ((f0 - f1) * 3.2 + (f2 - f3) * 1.5) * (1.0 - 0.45 * vUv.y));
	float ao = mix(0.45, 1.15, smoothstep(0.30, 0.68, f0 * 0.7 + f2 * 0.3));
	if (inside) { c = vec3(0.0075, 0.0078, 0.0115) * (0.7 + 0.6 * weave); ao = 0.5; }
	vec3 col = paint(c, n, v, ao, inside ? 0.12 : 0.85);
	if (inside) {
		// The lining keeps a night sky.
		vec2 q = vUv * vec2(46.0, 34.0), id = floor(q); float k = h2(id + 3.0); vec2 o = fract(q) - 0.5 - 0.6 * (vec2(h2(id + 7.0), h2(id + 13.0)) - 0.5);
		float s = step(0.80, k) * (0.0009 / (dot(o, o) + 0.0006)) * smoothstep(0.35, 0.0, length(o));
		s += step(0.965, k) * 0.35 * (smoothstep(0.02, 0.0, abs(o.x)) * smoothstep(0.4, 0.0, abs(o.y)) + smoothstep(0.02, 0.0, abs(o.y)) * smoothstep(0.4, 0.0, abs(o.x)));
		col += mix(vec3(0.55, 0.68, 1.0), vec3(1.0, 0.78, 0.42), step(0.9, k)) * s * uStars * (0.55 + 0.45 * sin(uTime * 1.1 + k * 90.0));
	}
	gl_FragColor = vec4(col, uFade);
}`;
export const HAIR_V = /* glsl */ `
uniform highp sampler2D uChain; uniform vec3 uHead; attribute float aWide, aTone; varying vec3 vN, vW, vT, vL;
${PLACE}${CURVE}
void main() {
	float t = position.x, s = position.y; int row = int(position.z + 0.5); float g = t * ${NODES - 1}.0; int i = int(min(floor(g), ${NODES - 2}.0)); float f = g - float(i);
	vec4 a = cr(f), d = crd(f); vec3 p = vec3(0.0), T = vec3(0.0);
	vec3 q0 = texelFetch(uChain, ivec2(0, row), 0).xyz, q1 = texelFetch(uChain, ivec2(1, row), 0).xyz, e1 = texelFetch(uChain, ivec2(${NODES - 1}, row), 0).xyz, e0 = texelFetch(uChain, ivec2(${NODES - 2}, row), 0).xyz;
	for (int k = 0; k < 4; k++) { int j = i + k - 1; vec3 q = j < 0 ? 2.0 * q0 - q1 : j > ${NODES - 1} ? 2.0 * e1 - e0 : texelFetch(uChain, ivec2(j, row), 0).xyz; p += q * a[k]; T += q * d[k]; }
	T = normalize(T); vec3 o = normalize(p - uHead), side = normalize(cross(T, o) + 1e-5), n = normalize(cross(side, T));
	float w = aWide * (0.62 + 0.38 * smoothstep(0.0, 0.22, t)) * (1.0 - 0.97 * pow(t, 1.9));
	p += side * s * w - n * s * s * w * 0.22;
	vN = normalize(n + side * s * 0.35); vT = T; vL = vec3(t, s, aTone); p.y *= uFlip; vN.y *= uFlip; vW = p; gl_Position = place(p);
}`;
export const HAIR_F = /* glsl */ `
varying vec3 vN, vW, vT, vL; uniform vec3 uHairCol, uHead; uniform float uFlip;
${LIGHT}${PALE}
void main() {
	vec3 v = normalize(cameraPosition - vW), n = normalize(vN); if (dot(n, v) < 0.0) n = normalize(n - 2.0 * dot(n, v) * v);
	float strand = texture2D(uGrain, vec2(vL.y * 0.22 + vL.z * 7.0, vL.x * 0.05 + vL.z * 3.0)).r, fine = texture2D(uGrain, vec2(vL.y * 0.9 + vL.z * 5.0, vL.x * 0.06)).g;
	// Split ends.
	if (vL.x > 0.72 && fine < (vL.x - 0.72) * 1.9) discard;
	vec3 o = normalize(mix(n, normalize((vW - uHead * vec3(1.0, uFlip, 1.0)) * vec3(1.0, 0.7, 1.0)), 0.72));
	float root = smoothstep(0.0, 0.5, vL.x), deep = smoothstep(0.30, 0.62, strand);
	vec3 c = uHairCol * mix(vec3(0.74, 0.75, 0.86), vec3(1.0), 0.35 + 0.35 * root + 0.30 * vL.z) * mix(0.88, 1.03, deep);
	float l = dot(o, uKey); vec3 col = pale(c, o, 1.0);
	// A band of light across the strands, and light through the thin ends.
	float th = dot(normalize(vT), normalize(uKey + v)); col += uKeyCol * c * 0.14 * pow(sqrt(max(0.0, 1.0 - th * th)), 42.0) * (0.35 + fine) * smoothstep(-0.2, 0.4, l);
	col += uKeyCol * c * 0.35 * pow(max(dot(-v, uKey), 0.0), 2.5) * (0.3 + 0.7 * vL.x);
	col += uRim * pow(1.0 - max(dot(o, v), 0.0), 3.0) * 0.5 * smoothstep(-0.4, 0.6, l);
	gl_FragColor = vec4(col, uFade);
}`;
export const STAR_V = /* glsl */ `attribute vec3 aAt; attribute float aSeed; uniform float uTime, uSize; varying vec2 vP; ${PLACE}
void main() { vec3 w = (modelMatrix * vec4(aAt, 1.0)).xyz; w.y *= uFlip; vec4 m = viewMatrix * vec4(w, 1.0); vP = position.xy; m.xy += position.xy * uSize * (0.75 + 0.6 * aSeed) * (0.92 + 0.08 * sin(uTime * 1.3 + aSeed * 40.0)); gl_Position = near(projectionMatrix * m); }`;
export const STAR_F = /* glsl */ `varying vec2 vP; uniform vec3 uStarCol; uniform float uFade, uSolid;
void main() { vec2 p = abs(vP); float d = pow(p.x, 0.52) + pow(p.y, 0.52), s = smoothstep(1.0, 0.90, d), core = smoothstep(0.80, 0.3, d); if (s < 0.02) discard; gl_FragColor = vec4(uStarCol * (0.75 + 1.4 * core * (1.0 - uSolid)), s * uFade); }`;
