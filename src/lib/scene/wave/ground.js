// @ts-nocheck
// ground.js : the ground, twice the same: in WGSL for the points of light, in JS for the feet and the eye.
const pcg = (v) => {
	const s = (Math.imul(v, 747796405) + 2891336453) >>> 0,
		w = Math.imul(((s >>> ((s >>> 28) + 4)) ^ s) >>> 0, 277803737) >>> 0;
	return ((w >>> 22) ^ w) >>> 0;
};
const h3 = (x, y, z) => pcg((x + pcg((y + pcg(z >>> 0)) >>> 0)) >>> 0) / 4294967296;
const mix = (a, b, t) => a + (b - a) * t;
export function ns(x, y, z) {
	const i = Math.floor(x),
		j = Math.floor(y),
		k = Math.floor(z),
		s = (f) => f * f * (3 - 2 * f),
		u = s(x - i),
		v = s(y - j),
		w = s(z - k);
	const l = (dy, dz) => mix(h3(i, j + dy, k + dz), h3(i + 1, j + dy, k + dz), u);
	return mix(mix(l(0, 0), l(1, 0), v), mix(l(0, 1), l(1, 1), v), w);
}
/** Height of the dunes at a place of the floor. */
export const dunes = (x, z, t) =>
	(ns(x * 0.062, z * 0.085, t * 0.02) - 0.45) * 6.0 +
	(ns(x * 0.19, z * 0.24, t * 0.03 + 7) - 0.5) * 1.5;
export const R0 = 17;
/** 0: the open wave .. 1: rolled up into a barrel around whoever sits there. */
export const shape = { tight: 0 },
	TIGHT = 0.72;
export const radius = (z, ahead, t) =>
	R0 * (1 - TIGHT * shape.tight) * (1 + 0.3 * ns(z * 0.03, 3, t * 0.02)) +
	Math.min(120, Math.max(0, ahead)) * 0.05 * (1 - shape.tight);
/** Height of the sheet under the eye, on the floor or where the wave already rises. */
export function under(x, z, t, base, playerZ) {
	const h = dunes(x, z, t);
	if (x >= base) return h;
	const R = radius(z, playerZ - z, t),
		d = Math.min(base - x, R * 0.95);
	return h + R - Math.sqrt(R * R - d * d);
}
export const GROUND = /* wgsl */ `
fn pcg(v: u32) -> u32 { let s = v * 747796405u + 2891336453u; let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
fn rnd(v: ptr<function, u32>) -> f32 { *v = pcg(*v); return f32(*v) / 4294967296.0; }
fn h3(p: vec3i) -> f32 { return f32(pcg(u32(p.x) + pcg(u32(p.y) + pcg(u32(p.z))))) / 4294967296.0; }
fn ns(p: vec3f) -> f32 { let i = vec3i(floor(p)); let f = fract(p); let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3i(1,0,0)), w.x), mix(h3(i + vec3i(0,1,0)), h3(i + vec3i(1,1,0)), w.x), w.y), mix(mix(h3(i + vec3i(0,0,1)), h3(i + vec3i(1,0,1)), w.x), mix(h3(i + vec3i(0,1,1)), h3(i + vec3i(1,1,1)), w.x), w.y), w.z); }
fn dunes(x: f32, s: f32) -> f32 { return (ns(vec3f(x * 0.062, s * 0.085, u.t * 0.02)) - 0.45) * 6.0 + (ns(vec3f(x * 0.19, s * 0.24, u.t * 0.03 + 7.0)) - 0.5) * 1.5; }
// One sheet: a floor that turns up at u.base, closes over the head and comes down again. x is the length along the sheet.
fn rad(s: f32) -> f32 { return ${R0}.0 * (1.0 - ${TIGHT} * u.come.x) * (1.0 + 0.30 * ns(vec3f(s * 0.03, 3.0, u.t * 0.02))) + clamp(u.ply.z - s, 0.0, 120.0) * 0.05 * (1.0 - u.come.x); }
fn sheet(x: f32, s: f32, lift: f32) -> vec3f {
  if (x > u.base) { return vec3f(x, lift, s); }
  let R = rad(s);
  let a = (u.base - x) / R; let r = R * (1.0 - 0.10 * (1.0 - u.come.x) * a) - lift; return vec3f(u.base - r * sin(a), R - r * cos(a), s); }`;
