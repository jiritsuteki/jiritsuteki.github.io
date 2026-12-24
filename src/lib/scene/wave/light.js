// @ts-nocheck
// light.js : the living light. Strands of points, fixed in the world, ever finer the closer the eye; added up on the graphics card.
import { GROUND } from './ground.js';
export const NL = 8,
	E0 = 6,
	K = 128,
	SL = 60000,
	DUST = 2400,
	EV = 16,
	ARCS = 110,
	THREADS = 20,
	PARTS = 16,
	GRID = 512,
	CELL = 0.11;

export async function card(low) {
	const ad = await navigator.gpu?.requestAdapter({
		powerPreference: low ? 'low-power' : 'high-performance'
	});
	if (!ad || ad.info?.isFallbackAdapter || /swiftshader/i.test(ad.info?.architecture ?? ''))
		return null; // a card made of software is no card
	const dev = await ad.requestDevice({
		requiredLimits: {
			maxStorageBufferBindingSize: ad.limits.maxStorageBufferBindingSize,
			maxBufferSize: ad.limits.maxBufferSize
		}
	});
	dev.onuncapturederror = (e) => console.error(e.error.message);
	dev.name = `${ad.info?.vendor} ${ad.info?.architecture}`;
	return dev;
}

export function createLight(dev, canvas, W, H, cap) {
	const ctx = canvas.getContext('webgpu'),
		fmt = navigator.gpu.getPreferredCanvasFormat();
	canvas.width = W;
	canvas.height = H;
	ctx.configure({ device: dev, format: fmt });
	const TW = Math.ceil(W / 4),
		TH = Math.ceil(H / 4),
		DW = Math.ceil(W / 2),
		DH = Math.ceil(H / 2),
		B = GPUBufferUsage,
		all = [],
		buf = (n, usage = B.STORAGE | B.COPY_DST) => {
			const b = dev.createBuffer({ size: n, usage: usage | (usage & B.STORAGE ? B.COPY_SRC : 0) });
			all.push(b);
			return b;
		};
	const maxS = Math.min(
			65535 * 2,
			Math.floor(Math.min(cap, dev.limits.maxStorageBufferBindingSize / 16) / K)
		),
		P = maxS * K;
	const U = buf(544, B.UNIFORM | B.COPY_DST),
		list = buf(maxS * 4),
		arg = buf(32, B.STORAGE | B.COPY_DST | B.COPY_SRC),
		ind = buf(32, B.COPY_DST | B.INDIRECT),
		pts = buf(P * 16),
		acc = buf(W * H * 4),
		over = buf(W * H * 4),
		dep = buf(DW * DH * 4),
		dep2 = buf(DW * DH * 4),
		hist = [buf(W * H * 4), buf(W * H * 4)],
		wave = [buf(GRID * GRID * 8), buf(GRID * GRID * 8)],
		g = [1, 2, 3, 4].map(() => buf(TW * TH * 4));
	const FS = 1024,
		fig = dev.createTexture({ size: [FS, FS], format: 'rgba8unorm', usage: 22 }),
		smp = dev.createSampler({ magFilter: 'linear', minFilter: 'linear' });
	const head = /* wgsl */ `
struct Un { t: f32, flow: f32, frame: f32, count: f32, cam: vec3f, F: f32, right: vec3f, calm: f32, up: vec3f, heart: f32, fwd: vec3f, base: f32, light: vec3f, power: f32, ply: vec3f, seat: f32,
  pcam: vec3f, keep: f32, pright: vec3f, big: f32, pup: vec3f, reach: f32, pfwd: vec3f, a2: f32, rect: vec4f, figz: f32, expo: f32, figpx: f32, dim: f32, hit: array<vec4f, 4>, come: vec4f, ev: array<vec4f, ${EV}> };
@group(0) @binding(0) var<uniform> u: Un;
const W = ${W}u; const H = ${H}u; const TW = ${TW}u; const TH = ${TH}u; const DW = ${DW}u; const DH = ${DH}u; const G = ${GRID}; const CELL = ${CELL}; const SL = ${SL}u; const NL = ${NL}u;
// come: x the threads around the figure (0..1 winding, 1..2 letting go), y how much they run, z how far they have run, w the figure white. big: which place. reach: how far from the figure there is light.
${GROUND}
struct Pt { w: f32, z: f32, xy: vec2f, p: vec3f, solid: f32 };
fn wrap(a: f32, E: f32, c: f32) -> f32 { return E * (a + floor(c / E - a + 0.5)); }
fn proj(i: Pt) -> Pt { var o = i; let d = o.p - u.cam; o.z = dot(d, u.fwd); o.xy = vec2f(f32(W) * 0.5 + u.F * dot(d, u.right) / o.z, f32(H) * 0.5 - u.F * dot(d, u.up) / o.z); return o; }
fn off(o: Pt) -> bool { return o.w == 0.0 || o.z < 0.25 || o.xy.x < 1.0 || o.xy.y < 1.0 || o.xy.x >= f32(W) - 2.0 || o.xy.y >= f32(H) - 2.0; }
struct Strand { E: f32, x: f32, s: f32, len: f32, run: f32, glow: f32, seed: u32 };
fn strand(id: u32) -> Strand { var o: Strand; let L = id / SL; o.E = ${E0}.0 * exp2(f32(L)); var sd = pcg(id * 2654435u + 77u); let a = rnd(&sd); let b = rnd(&sd); o.x = wrap(a, o.E, u.cam.x); o.s = wrap(b + u.come.z / o.E, o.E, u.cam.z); // come.z: how far the lines have rushed past
  o.len = o.E * (0.018 + 0.062 * rnd(&sd)); let life = rnd(&sd); o.run = fract(life + u.flow * (0.4 + rnd(&sd)) * 0.05 / (0.5 + 0.12 * o.E)); let r = rnd(&sd); o.glow = 0.42 + 3.4 * pow(r, 5.0); o.seed = sd; return o; }
fn bend(x: f32, s: f32) -> f32 { let ahead = min(abs(s - u.cam.z), 90.0); let k = 1.0 - 0.66 * u.big; return (ns(vec3f(x * 0.055 * k, s * 0.045 * k, u.t * 0.015)) - 0.5) * (2.0 + ahead * 0.20) + (ns(vec3f(x * 0.22 * k, s * 0.2 * k, 4.0)) - 0.5) * (0.5 + ahead * 0.05) * (1.0 - 0.75 * u.calm); }
fn far(x: f32, s: f32) -> f32 { return length(vec3f(x - u.cam.x, s - u.cam.z, u.a2)); }
fn arcs() -> f32 { return 74.0 * (1.0 + 1.05 * u.big); } // how much of the sheet is there, along its rise
// The world goes out towards the figure and is drawn again from it; while it opens, its edge is the brightest.
fn reached(p: vec3f) -> f32 { if (u.reach > 400.0) { return 1.0; } let d = distance(p, u.ply); let e = d / max(u.reach, 0.01); return (1.0 - smoothstep(0.35, 1.0, e)) * (1.0 + select(0.0, 1.0, u.come.x > 1.0) * 2.2 * smoothstep(0.25, 0.6, e)); }`;
	const wav = /* wgsl */ `
fn cell(i: vec2i) -> u32 { return u32((i.y & (G - 1)) * G + (i.x & (G - 1))); }
fn ripple(x: f32, s: f32) -> vec3f { let q = vec2f(x, s) / CELL; let i = vec2i(floor(q)); let f = fract(q); let a = wave[cell(i)].x; let b = wave[cell(i + vec2i(1, 0))].x; let c = wave[cell(i + vec2i(0, 1))].x; let d = wave[cell(i + vec2i(1, 1))].x;
  return vec3f(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(b - a, d - c, f.y) / CELL, mix(c - a, d - b, f.x) / CELL); }
// A step: one thin, soft ring that opens slowly and is gone. w: 0 a quiet step, 1 the wide ring of a stop.
fn ring(id: u32, k: u32) -> Pt { var o: Pt; let e = u.ev[id / ${ARCS}u]; let big = e.w; let n1 = fract(f32(k) * 0.7548777 + f32(id) * 0.5698403 + u.frame * 0.618034); let n2 = fract(f32(k) * 0.5698403 + f32(id) * 0.3819660 + u.frame * 0.7548777); let age = (u.t - e.z - 0.05 * n2) / (2.0 + 3.0 * big); if (age <= 0.0 || age >= 1.0) { return o; }
  let kk = (f32(k) + fract(u.frame * 0.618034 + f32(id) * 0.7548777)) / ${K}.0; let part = 3.0 * 6.2832 / ${ARCS}.0; let th = f32(id % ${ARCS}u) * part / 3.0 + (kk - 0.5) * part;
  let r = 0.10 + (1.0 + 6.5 * big * big) * (1.0 - pow(1.0 - age, 2.3)) + (n1 - 0.5) * (0.022 + 0.05 * age * (1.0 + 2.0 * big)); let x = e.x + cos(th) * r * 1.08; let s = e.y + sin(th) * r * 0.94;
  let w = ripple(x, s); o.p = sheet(x, s, dunes(x, s) + 0.012 + w.x * 0.5); o.solid = 0.0; let ed = distance(o.p, u.cam); let q = 1.0 - age; let bright = 1.0 + 2.6 / (1.0 + pow(distance(o.p, u.light) / 15.0, 3.0));
  o.w = (0.75 + 1.1 * big) * bright * smoothstep(0.0, 0.16, age) * q * q * (1.0 - cos(6.2832 * kk)) * part * r * u.F / ed * ${(1 / K).toFixed(6)}; return o; }
// The ground lines under the foot warm up and cool down again, like a breath.
fn warm(x: f32, s: f32) -> f32 { var g = 0.0; for (var i = 0; i < ${EV}; i++) { let e = u.ev[i]; let age = (u.t - e.z) / (2.0 + 3.0 * e.w); if (age <= 0.0 || age >= 1.0) { continue; } let r = 0.24 + 0.55 * age + 1.6 * e.w * age; let v = vec2f(x, s) - e.xy; let q = 1.0 - age; g += smoothstep(0.0, 0.14, age) * q * q * exp(-dot(v, v) / (r * r)); } return g; }
// Some threads leave the ground: they come in along it, climb and wind around the body.
fn coil(i: u32, q: f32, un: f32) -> vec3f { var sd = pcg(i * 7919u + 5u); let a = rnd(&sd); let b = rnd(&sd); let c = rnd(&sd); let d = rnd(&sd); let start = mix(2.6, 8.5, a) * (1.0 + 9.0 * un * un); let v = clamp((q - 0.40) / 0.60, 0.0, 1.0);
  // Around the body: wide leaning rings, each at its own height, slowly drawing closer.
  let r = mix(mix(0.50, 0.92, d), 0.40, v * v) * (1.0 + 0.05 * sin(7.0 * q + u.t * 0.7 + 6.0 * d)); let rr = r + (start - r) * pow(1.0 - min(q / 0.46, 1.0), 1.9); let turn = 6.2832 * (b + 0.32 * min(q / 0.46, 1.0) + mix(1.15, 2.1, c) * v) + u.t * mix(0.10, 0.22, a);
  let lean = mix(0.12, 0.62, fract(a * 7.3 + d)); let h = mix(0.22, 0.86, fract(b * 5.1 + c)) + r * lean * sin(turn + 6.2832 * c) + 0.18 * (v - 0.5);
  let x = u.ply.x + cos(turn) * rr; let s = u.ply.z + sin(turn) * rr; let p = sheet(x, s, dunes(x, s) + 0.02); return mix(p, vec3f(x, u.ply.y + max(h, 0.04), s), smoothstep(0.24, 0.50, q)); }
fn thread(id: u32, k: u32) -> Pt { var o: Pt; let i = id / ${PARTS}u; var sd = pcg(i * 104729u + 11u); let r1 = rnd(&sd); let r2 = rnd(&sd); let un = clamp(u.come.x - 1.0, 0.0, 1.0); let q = (f32(id % ${PARTS}u) + (f32(k) + fract(u.frame * 0.618034 + r1)) / ${K}.0) / ${PARTS}.0;
  let head = select(clamp(min(u.come.x, 1.0) * 1.6 - 0.6 * r1, 0.0, 1.0) * 1.08, 1.08 * (1.0 - clamp(un * 1.5 - 0.5 * r1, 0.0, 1.0)), un > 0.0); if (q >= head) { return o; }
  let e = 0.002; o.p = coil(i, q, un); let along = distance(coil(i, q + e, un), o.p) / e; let v = u.ply - u.cam; o.solid = 0.0; let body = smoothstep(0.38, 0.55, q); let ed = distance(o.p, u.cam);
  let run = fract(q * 2.2 - u.come.z * 0.010 - u.t * 0.16 + r2); let glow = 0.35 + 1.9 * smoothstep(0.0, 0.85, run) * smoothstep(1.0, 0.92, run); let lit = select(max(min(reached(o.p), 1.0), body), 1.0, un > 0.0);
  o.w = (0.7 + 1.9 * r2 * r2) * glow * lit * smoothstep(0.0, 0.16, q) * smoothstep(head, head - 0.08, q) * mix(0.8, 1.25, body) * (1.0 - un * un) * along * u.F / ed * ${(1 / (K * PARTS)).toFixed(8)};
  // Before the body: also shown over it (a minus tells).
  if (body > 0.6 && dot(o.p - u.ply, normalize(vec3f(v.x, 0.0, v.z))) < 0.0) { o.w = -o.w; } return o; }
fn point(id: u32, k: u32) -> Pt { var o: Pt; if (id >= SL * NL + ${DUST + EV * ARCS}u) { return thread(id - SL * NL - ${DUST + EV * ARCS}u, k); } if (id >= SL * NL + ${DUST}u) { return ring(id - SL * NL - ${DUST}u, k); }
  if (id >= SL * NL) { // dust in the air, seen only where light passes
    var d = pcg(id * 128u + k + 991u); let E = select(22.0, 110.0, (id & 1u) == 1u); let a = vec3f(rnd(&d), rnd(&d), rnd(&d)); let y = pow(a.y, 1.5) * E * 0.42;
    let q = vec3f(wrap(a.x, E, u.cam.x), y, wrap(a.z, E, u.cam.z)); let away = max(abs(q.x - u.cam.x), abs(q.z - u.cam.z)) / E; o.p = q + (vec3f(ns(vec3f(q.x, y, u.t * 0.12)), ns(vec3f(y, q.z, u.t * 0.10)), 0.5) - 0.5) * 1.6;
    let dl = distance(o.p, u.light); o.w = 0.9 * rnd(&d) * rnd(&d) * (0.06 + 4.0 / (1.0 + pow(dl / 12.0, 2.2))) * smoothstep(0.5, 0.36, away) * smoothstep(0.4, 1.6, distance(o.p, u.cam)) * min(reached(o.p), 1.0); o.solid = 0.0; return o; }
  let S = strand(id); var sp = pcg(id * 128u + k); let L = id / SL;
  // The points slide a little along their strand from frame to frame, so the frames together draw an unbroken line.
  let kk = (f32(k) + fract(u.frame * 0.618034 + f32(S.seed & 1023u) / 1024.0)) / ${K}.0; let x = S.x + S.len * (kk - 0.5) * (1.0 - 0.94 * u.come.y) + (S.run - 0.5) * S.len * 0.8;
  let d = far(x, S.s); let lv = log2(max(d, 0.01) / (0.2 * S.E)); let part = select(clamp(1.0 - abs(lv), 0.0, 1.0), 1.0, L == 0u && lv < 0.0); let arc = u.base - x;
  if (part <= 0.0 || arc > arcs()) { return o; }
  let wall = smoothstep(-26.0, 6.0, arc);
  // The strands bend together: folds, and light where they crowd. Standing still smooths them out.
  var s = S.s + bend(x, S.s) + u.come.y * S.len * (kk - 0.5) * 1.1; let near = max(abs(x - u.ply.x), abs(s - u.ply.z)); var rp = vec3f(0.0); if (near < 26.0) { rp = ripple(x, s) * smoothstep(26.0, 21.0, near); s += rp.z * 0.10; }
  let l0 = dunes(x, s); let l1 = dunes(x, s + 0.8); let e = abs(rp.x); let fly = select(0.0, e * rnd(&sp) * 3.0, rnd(&sp) > 0.93); o.p = sheet(x, s, l0 + rp.x * 0.8 + fly + (f32(S.seed >> 12u) / 1048576.0 - 0.5) * 0.004 * d); o.solid = select(1.0, 0.0, fly > 0.05);
  let R = rad(s); let a = max(arc, 0.0) / R; let nrm = normalize(vec3f(sin(a), cos(a), (l0 - l1) * 0.7 - rp.z * 0.5)); let to = u.light - o.p; let dl = length(to); let lam = max(dot(nrm, to / dl) * 0.75 + 0.25, 0.0); let eye = u.cam - o.p; let ed = length(eye);
  let lit = u.power * 64.0 * lam * lam / (1.0 + pow(dl / ((10.5 + 5.0 * u.heart) * (1.0 + 2.6 * u.big)), 2.5)) + 0.030 + 0.05 * exp(-d * 0.07);
  let grow = 7.5 / S.E; let lines = 0.22 + 1.9 * pow(ns(vec3f(S.s * grow * 3.0 + 0.7 * ns(vec3f(x * grow * 0.5, S.s * grow, 2.0)), x * grow * 0.09, 9.0 + f32(L))), 2.2) + 0.5 * smoothstep(0.4, 0.8, ns(vec3f(S.s * 1.25, x * 0.035, 9.0))) ;
  let ends = sin(3.14159 * S.run) * smoothstep(0.0, 0.18, kk) * smoothstep(1.0, 0.82, kk); let gone = 1.0 - smoothstep(0.6 * arcs(), arcs(), arc);
  // The figure keeps the light off the ground behind it.
  let sd = normalize(u.ply.xz - u.light.xz); let sv = vec2f(x, s) - u.ply.xz; let sl = dot(sv, sd); let sw = abs(sv.x * sd.y - sv.y * sd.x); let body = length(sv); let shade = (1.0 - 0.45 * exp(-body * body * 0.16)) * (1.0 - 0.6 * smoothstep(-0.3, 0.2, sl) * exp(-max(sl, 0.0) * 0.45) * (1.0 - smoothstep(0.0, 0.62 + max(sl, 0.0) * 0.12, sw)));
  let hi = max(rp.x, 0.0); let lo = max(-rp.x, 0.0); let crest = (1.0 + 3.0 * smoothstep(0.02, 0.20, hi)) * (1.0 - 0.7 * smoothstep(0.01, 0.10, lo)); var carry = 0.30 * smoothstep(0.012, 0.16, hi); carry += u.come.y * (0.10 + 0.55 * lines * lines) * smoothstep(60.0, 8.0, d); if (near < 9.0) { carry += 0.42 * warm(x, s); }
  let rho = u.count * ${K}.0 / (S.E * S.E); let see = pow(max(abs(dot(nrm, eye / ed)), 0.03), 0.8);
  o.w = (lit * crest + carry) * shade * ends * gone * lines * S.glow * part * mix(select(0.75, 1.25, rnd(&sp) > 0.5), 1.0, smoothstep(5.0, 25.0, d)) * see * u.F * u.F / (ed * ed * rho) * exp(-d * 0.006 * (1.0 - 0.4 * u.big)) * reached(o.p); return o; }`;
	const shared = head,
		mod = (code) => dev.createShaderModule({ code: shared + code }),
		cp = (code) =>
			dev.createComputePipeline({
				layout: 'auto',
				compute: { module: mod(code), entryPoint: 'main' }
			}),
		rw = 'var<storage, read_write>',
		wv = `@group(0) @binding(6) ${rw} wave: array<vec2f>;`;
	const all3 = '@builtin(global_invocation_id) g: vec3u';
	// 1. which strands can be seen at all
	const pCull =
		cp(`@group(0) @binding(1) ${rw} list: array<u32>; @group(0) @binding(2) ${rw} arg: array<atomic<u32>>;
@compute @workgroup_size(256) fn main(${all3}) { let n = u32(u.count); var id = g.x; let total = n * (NL - 1u + u32(u.big)); if (id >= total + ${DUST + EV * ARCS + THREADS * PARTS}u) { return; }
  if (id < total) { id = (id / n) * SL + id % n; let S = strand(id); let d = far(S.x, S.s); let h = S.len * 0.9; if (d - h > 0.4 * S.E || (id >= SL && d + h < 0.1 * S.E) || u.base - S.x - h > arcs()) { return; }
    let ahead = min(abs(S.s - u.cam.z), 90.0); let sb = S.s + bend(S.x, S.s); let c = sheet(S.x, sb, dunes(S.x, sb)) - u.cam; let r = h + 0.35 + ahead * 0.03; let z = dot(c, u.fwd); if (z < -r || (u.reach < 400.0 && distance(c + u.cam, u.ply) > u.reach + r)) { return; }
    let tx = f32(W) * 0.5 / u.F; let ty = f32(H) * 0.5 / u.F; if (abs(dot(c, u.right)) - z * tx > r * sqrt(1.0 + tx * tx) || abs(dot(c, u.up)) - z * ty > r * sqrt(1.0 + ty * ty)) { return; } } else { id = SL * NL + id - total; if (id >= SL * NL + ${DUST + EV * ARCS}u) { if (u.come.x <= 0.0) { return; } } else if (id >= SL * NL + ${DUST}u) { let e = u.ev[(id - SL * NL - ${DUST}u) / ${ARCS}u]; if (u.t - e.z > 1.7 + 1.5 * e.w || u.t < e.z) { return; } } }
  let k = atomicAdd(&arg[3], 1u); if (k < ${maxS}u) { list[k] = id; } }`);
	const pArg = cp(
		`@group(0) @binding(2) ${rw} arg: array<u32>; @compute @workgroup_size(1) fn main() { arg[4] = arg[3]; arg[3] = min(arg[3], ${maxS}u); arg[0] = (arg[3] + 1u) / 2u; arg[1] = 1u; arg[2] = 1u; }`
	);
	// 2. where the points are, and what stands in front
	const pDep =
		cp(`@group(0) @binding(1) ${rw} list: array<u32>; @group(0) @binding(2) ${rw} arg: array<u32>; @group(0) @binding(3) ${rw} dep: array<atomic<u32>>; @group(0) @binding(5) ${rw} pts: array<vec4f>; ${wv} ${wav}
@compute @workgroup_size(256) fn main(${all3}) { let i = g.x / ${K}u; if (i >= arg[3]) { return; } let o = proj(point(list[i], g.x % ${K}u)); let bad = off(o); pts[g.x] = vec4f(o.xy, o.z, select(o.w, 0.0, bad)); if (bad || o.solid < 0.5) { return; } atomicMin(&dep[u32(o.xy.y) / 2u * DW + u32(o.xy.x) / 2u], u32(o.z * 1000.0)); }`);
	const pFill =
		cp(`@group(0) @binding(1) ${rw} dep: array<u32>; @group(0) @binding(2) ${rw} o: array<u32>;
@compute @workgroup_size(64) fn main(${all3}) { if (g.x >= DW || g.y >= DH) { return; } let me = dep[g.y * DW + g.x]; let lim = f32(me) * 0.75; var n = 0u; var far = 0u; for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) { let j = clamp(vec2i(g.xy) + vec2i(x, y), vec2i(0), vec2i(i32(DW) - 1, i32(DH) - 1)); let v = dep[u32(j.y) * DW + u32(j.x)]; if (f32(v) < lim) { n++; far = max(far, v); } } } o[g.y * DW + g.x] = select(me, far, n >= 9u); }`);
	// 3. add the light up
	const pAdd =
		cp(`@group(0) @binding(1) ${rw} dep: array<u32>; @group(0) @binding(2) ${rw} acc: array<atomic<u32>>; @group(0) @binding(3) ${rw} arg: array<u32>; @group(0) @binding(4) ${rw} over: array<atomic<u32>>; @group(0) @binding(5) ${rw} pts: array<vec4f>;
@compute @workgroup_size(256) fn main(${all3}) { if (g.x / ${K}u >= arg[3]) { return; } var c = pts[g.x]; if (c.w == 0.0) { return; } let before = c.w < 0.0; c.w = abs(c.w);
  let dq = c.xy / 2.0 - 0.5; let di = vec2i(floor(dq)); let dr = fract(dq); var vis = 0.0; let bias = 0.06 + 0.012 * c.z + min(c.z * c.z * 1.8 / (u.F * max(u.cam.y - u.ply.y, 0.8)), 2.6 + 7.0 * u.big);
  for (var k = 0; k < 4; k++) { let q = vec2i(k & 1, k >> 1); let j = clamp(di + q, vec2i(0), vec2i(i32(DW) - 1, i32(DH) - 1)); let m = mix(1.0 - dr, dr, vec2f(q)); vis += m.x * m.y * (1.0 - smoothstep(bias, bias * 2.0, c.z - f32(dep[u32(j.y) * DW + u32(j.x)]) * 0.001)); } if (vis < 0.01) { return; }
  let w = min(c.w * vis, 60.0) * 1000.0; let i = vec2u(c.xy); let f = fract(c.xy); let b = i.y * W + i.x; atomicAdd(&acc[b], u32(w * (1.0 - f.x) * (1.0 - f.y))); atomicAdd(&acc[b + 1u], u32(w * f.x * (1.0 - f.y))); atomicAdd(&acc[b + W], u32(w * (1.0 - f.x) * f.y)); atomicAdd(&acc[b + W + 1u], u32(w * f.x * f.y));
  if (before) { atomicAdd(&over[b], u32(w * (1.0 - f.x) * (1.0 - f.y))); atomicAdd(&over[b + 1u], u32(w * f.x * (1.0 - f.y))); atomicAdd(&over[b + W], u32(w * (1.0 - f.x) * f.y)); atomicAdd(&over[b + W + 1u], u32(w * f.x * f.y)); } }`);
	// 4. carry the last frames along with the eye
	const pHist =
		cp(`@group(0) @binding(1) ${rw} acc: array<u32>; @group(0) @binding(2) ${rw} o: array<f32>; @group(0) @binding(3) ${rw} h: array<f32>; @group(0) @binding(4) ${rw} dep: array<u32>;
fn cub(t: f32) -> vec4f { return vec4f(((-0.5 * t + 1.0) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1.0, ((-1.5 * t + 2.0) * t + 0.5) * t, (0.5 * t - 0.5) * t * t); }
@compute @workgroup_size(64) fn main(${all3}) { if (g.x >= W || g.y >= H) { return; } let i = g.y * W + g.x; let v = f32(acc[i]) * 0.001; let p = vec2f(g.xy) + 0.5; let dq = p / 2.0 - 0.5; let di = vec2i(floor(dq)); let df = fract(dq); var zi = 0.0; for (var k = 0; k < 4; k++) { let o = vec2i(k & 1, k >> 1); let j = clamp(di + o, vec2i(0), vec2i(i32(DW) - 1, i32(DH) - 1)); let m = mix(1.0 - df, df, vec2f(o)); zi += m.x * m.y / min(f32(dep[u32(j.y) * DW + u32(j.x)]) * 0.001, 400.0); } let z = 1.0 / zi;
  let w = u.cam + (u.fwd + u.right * (p.x - f32(W) * 0.5) / u.F - u.up * (p.y - f32(H) * 0.5) / u.F) * z - u.pcam; let pz = dot(w, u.pfwd); let q0 = vec2f(f32(W) * 0.5 + u.F * dot(w, u.pright) / pz, f32(H) * 0.5 - u.F * dot(w, u.pup) / pz);
  // What has just come in at the edge of the picture has no past: it borrows that of its neighbour, or it would show as grain.
  let q = select(q0, clamp(q0, vec2f(2.5), vec2f(f32(W), f32(H)) - 3.5), distance(q0, clamp(q0, vec2f(2.5), vec2f(f32(W), f32(H)) - 3.5)) < 24.0); var r = v; if (pz > 0.1 && q.x > 1.0 && q.y > 1.0 && q.x < f32(W) - 2.0 && q.y < f32(H) - 2.0) { let e = q - 0.5; let j = vec2i(floor(e)); let f = e - vec2f(j); let wx = cub(f.x); let wy = cub(f.y); var old = 0.0; for (var y = 0; y < 4; y++) { var row = 0.0; let jy = u32(clamp(j.y + y - 1, 0, i32(H) - 1)) * W; for (var x = 0; x < 4; x++) { row += h[jy + u32(clamp(j.x + x - 1, 0, i32(W) - 1))] * wx[x]; } old += row * wy[y]; } r = mix(v, max(old, 0.0), u.keep); } o[i] = r; }`);
	const pDown =
		cp(`@group(0) @binding(1) ${rw} hist: array<f32>; @group(0) @binding(2) ${rw} o: array<f32>;
@compute @workgroup_size(64) fn main(${all3}) { if (g.x >= TW || g.y >= TH) { return; } var s = 0.0; for (var y = 0u; y < 4u; y++) { for (var x = 0u; x < 4u; x++) { s += min(hist[min(g.y * 4u + y, H - 1u) * W + min(g.x * 4u + x, W - 1u)], 6.0); } } o[g.y * TW + g.x] = s / 16.0; }`);
	const blur = (dx, dy, r) =>
		cp(`@group(0) @binding(1) ${rw} a: array<f32>; @group(0) @binding(2) ${rw} o: array<f32>;
@compute @workgroup_size(64) fn main(${all3}) { if (g.x >= TW || g.y >= TH) { return; } var s = 0.0; var n = 0.0; for (var i = -16; i <= 16; i++) { let e = f32(i) / 16.0; let w = exp(-e * e * 4.0); let x = clamp(i32(g.x) + i * ${dx * r}, 0, i32(TW) - 1); let y = clamp(i32(g.y) + i * ${dy * r}, 0, i32(TH) - 1); s += a[u32(y) * TW + u32(x)] * w; n += w; } o[g.y * TW + g.x] = s / n; }`);
	const pB = [blur(1, 0, 1), blur(0, 1, 1), blur(1, 0, 5), blur(0, 1, 5)];
	// The answer of the ground: a real wave on the sheet. It runs faster along the strands and unevenly, so no ring is a circle.
	const pWave =
		cp(`@group(0) @binding(6) ${rw} a: array<vec2f>; @group(0) @binding(7) ${rw} b: array<vec2f>;
fn cell(i: vec2i) -> u32 { return u32((i.y & (G - 1)) * G + (i.x & (G - 1))); }
@compute @workgroup_size(64) fn main(${all3}) { if (g.x >= u32(G) || g.y >= u32(G)) { return; } let c = vec2i(floor(u.ply.xz / CELL)); let j = c + ((vec2i(g.xy) - c + G / 2) & vec2i(G - 1)) - G / 2; let p = vec2f(j) * CELL; let m = a[cell(j)];
  let r = length(p - u.ply.xz); let n = 0.72 + 0.62 * ns(vec3f(p * 0.55, 1.0)); let lx = a[cell(j + vec2i(1, 0))].x + a[cell(j - vec2i(1, 0))].x - 2.0 * m.x; let ly = a[cell(j + vec2i(0, 1))].x + a[cell(j - vec2i(0, 1))].x - 2.0 * m.x; let dt = 1.0 / 120.0; let cc = 4.2 * n / CELL;
  var v = m.y + dt * cc * cc * (lx * 1.45 + ly * 0.75); var h = m.x; v *= exp(-dt * (0.55 + 14.0 * smoothstep(20.0, 27.0, r))); h = h * exp(-dt * 14.0 * smoothstep(20.0, 27.0, r)) + dt * v;
  { for (var i = 0; i < 4; i++) { let q = u.hit[i]; if (q.z == 0.0) { continue; } let e = dot(p - q.xy, p - q.xy) / (q.w * q.w); h -= q.z * (1.0 - e) * exp(-e); } } b[cell(j)] = vec2f(clamp(h, -1.0, 1.0), v); }`);
	const mS =
		mod(`@group(0) @binding(1) var<storage, read> hist: array<f32>; @group(0) @binding(2) var<storage, read> a: array<f32>; @group(0) @binding(3) var<storage, read> b: array<f32>; @group(0) @binding(4) var fig: texture_2d<f32>; @group(0) @binding(5) var<storage, read> dep: array<u32>; @group(0) @binding(6) var smp: sampler; @group(0) @binding(7) var<storage, read> over: array<u32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0); }
fn bi(p: vec2f, w: i32) -> f32 { let q = p / 4.0 - 0.5; let i = vec2i(floor(q)); let f = fract(q); var s = 0.0; for (var k = 0; k < 4; k++) { let o = vec2i(k & 1, k >> 1); let j = clamp(i + o, vec2i(0), vec2i(i32(TW) - 1, i32(TH) - 1)); let v = u32(j.y) * TW + u32(j.x); let m = mix(1.0 - f, f, vec2f(o)); var x = 0.0; if (w == 0) { x = a[v]; } else if (w == 1) { x = b[v]; } else { let q2 = vec2u(clamp(p * 0.5, vec2f(0.0), vec2f(f32(DW) - 1.0, f32(DH) - 1.0))); x = min(f32(dep[q2.y * DW + q2.x]) * 0.001, 900.0); } s += x * m.x * m.y; } return s; }
// The figure fills with white from the ground up, and empties into the ground again.
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { var v = 0.0; var nn = 0.0; let sg = 0.5; for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let e = exp(-f32(x * x + y * y) / (2.0 * sg * sg)); let j = clamp(vec2i(p.xy) + vec2i(x, y), vec2i(0), vec2i(i32(W) - 1, i32(H) - 1)); v += min(hist[u32(j.y) * W + u32(j.x)], 14.0) * e; nn += e; } } v /= nn;
  let ga = bi(p.xy, 0); let gb = bi(p.xy, 1); var x = v * 1.05 + ga * 0.30 + gb * 0.30; var col = 1.0 - exp(-x * u.expo * vec3f(0.93, 0.98, 1.10)); col = pow(col, vec3f(0.92));
  let q = (p.xy - u.rect.xy) / u.rect.zw; if (all(q > vec2f(0.0)) && all(q < vec2f(1.0))) { let k = u.figpx / ${FS}.0; let o = k / u.rect.zw * 0.25; var t = vec4f(0.0); for (var i = 0; i < 4; i++) { t += 0.25 * textureSampleLevel(fig, smp, q * k + o * (vec2f(f32(i & 1), f32(i >> 1)) * 2.0 - 1.0), 0.0); }
    let front = smoothstep(0.9, 0.45, (u.figz - bi(p.xy, 2)) / (1.0 + 0.12 * max(u.figz - 6.0, 0.0))); let al = t.a * front; col = col * (1.0 - al) + mix(t.rgb, vec3f(0.95, 0.97, 1.0) * t.a, smoothstep(0.0, 0.14, q.y - mix(0.90, 0.24, u.come.w))) * u.dim * front + (1.0 - exp(-gb * u.expo * 0.10)) * al;
    if (u.come.x > 0.0) { col += (1.0 - exp(-f32(over[u32(p.y) * W + u32(p.x)]) * 0.001 * u.expo * vec3f(0.93, 0.98, 1.10))) * al; } }
  var sd = pcg(u32(p.x) + pcg(u32(p.y) + pcg(u32(u.t * 60.0)))); let gr = rnd(&sd) - 0.5; let e = p.xy / vec2f(f32(W), f32(H)) - 0.5; col = col * (1.0 - 0.55 * dot(e, e)) + gr * 0.03 * (0.3 + col); return vec4f(col, 1.0); }`);
	const pShow = dev.createRenderPipeline({
		layout: 'auto',
		vertex: { module: mS, entryPoint: 'vs' },
		fragment: { module: mS, entryPoint: 'fs', targets: [{ format: fmt }] }
	});
	const bg = (p, ...r) =>
			dev.createBindGroup({
				layout: p.getBindGroupLayout(0),
				entries: r.map(([b, x]) => ({
					binding: b,
					resource:
						x instanceof GPUTexture ? x.createView() : x instanceof GPUSampler ? x : { buffer: x }
				}))
			}),
		u0 = [0, U];
	const Gr = {
		cull: bg(pCull, u0, [1, list], [2, arg]),
		arg: bg(pArg, [2, arg]),
		dep: bg(pDep, u0, [1, list], [2, arg], [3, dep], [5, pts], [6, wave[0]]),
		fill: bg(pFill, [1, dep], [2, dep2]),
		add: bg(pAdd, u0, [1, dep2], [2, acc], [3, arg], [4, over], [5, pts]),
		hist: [0, 1].map((i) => bg(pHist, u0, [1, acc], [2, hist[i]], [3, hist[1 - i]], [4, dep2])),
		down: [0, 1].map((i) => bg(pDown, [1, hist[i]], [2, g[0]])),
		blur: [
			bg(pB[0], [1, g[0]], [2, g[1]]),
			bg(pB[1], [1, g[1]], [2, g[2]]),
			bg(pB[2], [1, g[2]], [2, g[1]]),
			bg(pB[3], [1, g[1]], [2, g[3]])
		],
		wave: [bg(pWave, u0, [6, wave[0]], [7, wave[1]]), bg(pWave, u0, [6, wave[1]], [7, wave[0]])],
		show: [0, 1].map((i) =>
			bg(pShow, u0, [1, hist[i]], [2, g[2]], [3, g[3]], [4, fig], [5, dep2], [6, smp], [7, over])
		)
	};
	const far = new Uint32Array(DW * DH).fill(4e9),
		zero = new Uint32Array(8);
	let flip = 0;
	const d = (v) => Math.ceil(v / 64);
	return {
		W,
		H,
		FS,
		fig,
		arg,
		maxS,
		U,
		/** data: the uniform block; count: strands per level; steps: pairs of wave steps in this frame. */
		frame(data, count, steps, image) {
			dev.queue.writeBuffer(U, 0, data);
			dev.queue.writeBuffer(dep, 0, far);
			dev.queue.writeBuffer(arg, 0, zero);
			if (image)
				dev.queue.copyExternalImageToTexture(
					{ source: image },
					{ texture: fig, premultipliedAlpha: true },
					[FS, FS]
				);
			const e = dev.createCommandEncoder();
			e.clearBuffer(acc);
			e.clearBuffer(over);
			const run = (p, b, x, y = 1) => {
				const q = e.beginComputePass();
				q.setPipeline(p);
				q.setBindGroup(0, b);
				if (typeof x === 'string') q.dispatchWorkgroupsIndirect(ind, 0);
				else q.dispatchWorkgroups(x, y);
				q.end();
			};
			if (steps) {
				run(pWave, Gr.wave[0], d(GRID), GRID);
				run(pWave, Gr.wave[1], d(GRID), GRID);
			}
			run(pCull, Gr.cull, Math.ceil((count * NL + DUST + EV * ARCS + THREADS * PARTS) / 256));
			run(pArg, Gr.arg, 1);
			e.copyBufferToBuffer(arg, 0, ind, 0, 32);
			run(pDep, Gr.dep, 'list');
			run(pFill, Gr.fill, d(DW), DH);
			run(pAdd, Gr.add, 'list');
			flip = 1 - flip;
			run(pHist, Gr.hist[flip], d(W), H);
			run(pDown, Gr.down[flip], d(TW), TH);
			pB.forEach((p, i) => run(p, Gr.blur[i], d(TW), TH));
			const r = e.beginRenderPass({
				colorAttachments: [
					{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }
				]
			});
			r.setPipeline(pShow);
			r.setBindGroup(0, Gr.show[flip]);
			r.draw(3);
			r.end();
			dev.queue.submit([e.finish()]);
		},
		bufs: { list, arg, pts, acc, dep, dep2, h0: hist[0], h1: hist[1], wave: wave[0] },
		async peek(b, n = 64, at = 0, T = Float32Array) {
			const r = dev.createBuffer({ size: n * 4, usage: B.MAP_READ | B.COPY_DST }),
				e = dev.createCommandEncoder();
			e.copyBufferToBuffer(this.bufs[b], at * 4, r, 0, n * 4);
			dev.queue.submit([e.finish()]);
			await r.mapAsync(1);
			return [...new T(r.getMappedRange())];
		},
		async seen() {
			const r = dev.createBuffer({ size: 32, usage: B.MAP_READ | B.COPY_DST }),
				e = dev.createCommandEncoder();
			e.copyBufferToBuffer(arg, 0, r, 0, 32);
			dev.queue.submit([e.finish()]);
			await r.mapAsync(1);
			const v = [...new Uint32Array(r.getMappedRange())];
			r.destroy();
			return v;
		},
		done: () => dev.queue.onSubmittedWorkDone(),
		destroy() {
			for (const b of all) b.destroy();
			fig.destroy();
		}
	};
}
