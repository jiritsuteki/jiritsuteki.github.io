// @ts-nocheck
import * as THREE from 'three';
import { Cloak, NU, NV, cloakMask } from './cloth.js';
import { Hair, NODES, comb, hairGeometry } from './hair.js';
import { drawFace } from './face.js';
import { BODY_V, BODY_F, CLOAK_V, CLOAK_F, HAIR_V, HAIR_F, STAR_V, STAR_F } from './shaders.js';
import MOVES from './data/moves.json';
import META from './data/body.json';
import BODY_URL from './data/body.pack?url';

/** The wanderer: body, motion, cloak, hair. A place only gives: where, how fast, the wind, the light. */

const V3 = THREE.Vector3,
	Q4 = THREE.Quaternion,
	TAU = Math.PI * 2,
	{ clamp, lerp } = THREE.MathUtils;
const X = new V3(1, 0, 0),
	Y = new V3(0, 1, 0),
	Z = new V3(0, 0, 1);
const seeded = (s) => () => {
	s = (s + 0x6d2b79f5) | 0;
	let t = Math.imul(s ^ (s >>> 15), 1 | s);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const smooth = (a, b, x) => {
	const t = clamp((x - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};
const ease = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));
/** Damped spring toward a goal: frequency in Hz, damping 1 = no overshoot. */
class Spring {
	constructor(f, z) {
		this.f = f * TAU;
		this.z = z;
		this.x = 0;
		this.v = 0;
	}
	to(goal, dt) {
		const n = Math.max(1, Math.ceil(dt / 0.008)),
			h = dt / n;
		for (let i = 0; i < n; i++) {
			this.v += ((goal - this.x) * this.f * this.f - 2 * this.z * this.f * this.v) * h;
			this.x += this.v * h;
		}
		return this.x;
	}
}

/** A smooth curve through keys [u, value], still at both ends. */
const keyed = (u, k) => {
	let i = 0;
	while (i < k.length - 2 && u > k[i + 1][0]) i++;
	const m = (j) =>
			j <= 0 || j >= k.length - 1 ? 0 : (k[j + 1][1] - k[j - 1][1]) / (k[j + 1][0] - k[j - 1][0]),
		[a, p] = k[i],
		[b, q] = k[i + 1],
		h = b - a,
		t = clamp((u - a) / h, 0, 1),
		t2 = t * t,
		t3 = t2 * t;
	return (
		(2 * t3 - 3 * t2 + 1) * p +
		(t3 - 2 * t2 + t) * h * m(i) +
		(3 * t2 - 2 * t3) * q +
		(t3 - t2) * h * m(i + 1)
	);
};

export const SPEED = { walk: 1.4, run: 4.5 };

/** Root group, bones in the bind pose, and the body as one skinned geometry. */
async function loadBody() {
	const bin = await unpack(BODY_URL),
		root = new THREE.Group(),
		bones = {},
		list = [];
	for (const b of MOVES.bones) {
		const o = new THREE.Bone();
		o.name = b.name;
		o.position.fromArray(b.pos);
		o.quaternion.fromArray(b.bind);
		bones[b.name] = o;
		list.push(o);
		if (b.parent) bones[b.parent].add(o);
	}
	root.add(bones.root);
	root.updateMatrixWorld(true);
	const skeleton = new THREE.Skeleton(list); // bound first; the head then sits lower in the collar and a little larger
	const bind = Object.fromEntries(list.map((b) => [b.name, b.matrixWorld.clone()]));
	const nV = META.reduce((s, m) => s + m.verts, 0),
		nT = META.reduce((s, m) => s + m.tris, 0),
		index = new Uint32Array(nT * 3);
	const A = {
		position: new Float32Array(nV * 3),
		normal: new Float32Array(nV * 3),
		skinWeight: new Float32Array(nV * 4),
		skinIndex: new Uint16Array(nV * 4),
		aAo: new Float32Array(nV),
		aMat: new Float32Array(nV)
	};
	let v0 = 0,
		t0 = 0;
	for (const m of META) {
		let o = m.at;
		const n = m.verts,
			cut = (T, count) => {
				const a = new T(bin.slice(o, o + count * T.BYTES_PER_ELEMENT));
				o += count * T.BYTES_PER_ELEMENT;
				return a;
			};
		A.position.set(cut(Float32Array, n * 3), v0 * 3);
		A.normal.set(cut(Float32Array, n * 3), v0 * 3);
		A.skinWeight.set(cut(Float32Array, n * 4), v0 * 4);
		A.aAo.set(cut(Float32Array, n), v0);
		A.skinIndex.set(cut(Uint16Array, n * 4), v0 * 4);
		const t = cut(Uint32Array, m.tris * 3);
		for (let i = 0; i < t.length; i++) index[t0 * 3 + i] = t[i] + v0;
		A.aMat.fill(m.mat, v0, v0 + n);
		v0 += n;
		t0 += m.tris;
	}
	const geometry = new THREE.BufferGeometry();
	for (const [k, a] of Object.entries(A))
		geometry.setAttribute(k, new THREE.BufferAttribute(a, a.length / nV));
	geometry.setIndex(new THREE.BufferAttribute(index, 1));
	// The collar opens a little at the top, so the chin sinks into it.
	for (let i = 0; i < nV; i++)
		if (A.aMat[i] === 4) {
			const t = smooth(1.31, 1.42, A.position[i * 3 + 1]);
			A.position[i * 3] *= 1 + 0.16 * t;
			A.position[i * 3 + 2] =
				A.position[i * 3 + 2] * (1 + 0.14 * t) + 0.016 * t * (A.position[i * 3 + 2] > 0 ? 1 : 0.2);
			A.position[i * 3 + 1] += 0.01 * t;
			const u = 0.17 * smooth(1.312, 1.255, A.position[i * 3 + 1]);
			A.position[i * 3] *= 1 - u;
			A.position[i * 3 + 2] -= u * (A.position[i * 3 + 2] + 0.018);
		} // its foot slips under the cloak
	// The scarf covers the mouth: its upper edge is drawn up to the nose in front and goes with the head.
	{
		const iH = list.indexOf(bones.Head);
		for (let i = 0; i < nV; i++)
			if (A.aMat[i] === 4) {
				const p = i * 3,
					q = i * 4,
					y = A.position[p + 1],
					z = A.position[p + 2] + 0.01,
					f = 0.5 + (0.5 * z) / (Math.hypot(A.position[p], z) || 1),
					t = smooth(1.3, 1.425, y),
					h = smooth(1.325, 1.4, y) * (0.35 + 0.65 * f);
				A.position[p + 1] += t * lerp(0.012, 0.06, f * f);
				let k = [0, 1, 2, 3].find((n) => A.skinIndex[q + n] === iH);
				if (k === undefined) {
					k = 0;
					for (let n = 1; n < 4; n++) if (A.skinWeight[q + n] < A.skinWeight[q + k]) k = n;
					A.skinIndex[q + k] = iH;
					A.skinWeight[q + k] = 0;
				}
				for (let n = 0; n < 4; n++) A.skinWeight[q + n] *= 1 - h;
				A.skinWeight[q + k] += h;
				const s = A.skinWeight[q] + A.skinWeight[q + 1] + A.skinWeight[q + 2] + A.skinWeight[q + 3];
				for (let n = 0; n < 4; n++) A.skinWeight[q + n] /= s;
			}
	}
	bones.Head.position.multiplyScalar(0.62);
	bones.Head.scale.setScalar(1.1);
	root.updateMatrixWorld(true);
	// The collar's outline in the frame of the neck: the hair rests on it.
	const NA = 28,
		NH = 14,
		inv = bind.neck_01.clone().invert(),
		p = new V3(),
		p2 = new V3(),
		pts = [],
		iH = list.indexOf(bones.Head),
		toHead = bones.Head.matrixWorld.clone().multiply(bind.Head.clone().invert());
	for (let i = 0; i < nV; i++)
		if (A.aMat[i] === 4) {
			p.fromArray(A.position, i * 3);
			let w = 0;
			for (let n = 0; n < 4; n++) if (A.skinIndex[i * 4 + n] === iH) w = A.skinWeight[i * 4 + n];
			pts.push(p.lerp(p2.copy(p).applyMatrix4(toHead), w).applyMatrix4(inv).toArray());
		}
	const ys = pts.map((q) => q[1]),
		low = Math.min(...ys),
		top = Math.max(...ys),
		mid = (k) => (Math.min(...pts.map((q) => q[k])) + Math.max(...pts.map((q) => q[k]))) / 2,
		cx = mid(0),
		cz = mid(2),
		map = new Float32Array(NA * NH),
		cell = (y) => clamp(((y - low) / (top - low)) * (NH - 1), 0, NH - 1);
	for (const q of pts) {
		const a = ((Math.atan2(q[0] - cx, q[2] - cz) / TAU + 1) % 1) * NA,
			i = Math.round(a) % NA,
			j = Math.round(cell(q[1])),
			r = Math.hypot(q[0] - cx, q[2] - cz);
		for (const j2 of [j, Math.max(0, j - 1)]) map[j2 * NA + i] = Math.max(map[j2 * NA + i], r);
	}
	const collar = {
		cx,
		cz,
		low: low - 0.1,
		top: top + 0.035,
		at(a, y) {
			const u = ((a / TAU + 1) % 1) * NA,
				i = Math.floor(u) % NA,
				f = u - Math.floor(u),
				j = Math.round(cell(y)) * NA;
			return (
				(lerp(map[j + i], map[j + ((i + 1) % NA)], f) + 0.02) *
					(y > top ? 1 - (0.16 * (y - top)) / 0.035 : 1) +
				Math.max(0, low + 0.06 - y) * 1.5
			);
		}
	};
	return { root, bones, list, skeleton, bind, geometry, collar };
}

/** Poses the bones: stand, walk, run mixed by speed; then weight, breath, arms, head, jump on top. */
function mover(root, bones, list, rand) {
	const G = MOVES.gaits,
		CL = MOVES.clips,
		q1 = new Q4(),
		q2 = new Q4(),
		q3 = new Q4(),
		pw = new Q4(),
		tw = new Q4(),
		ax = new V3(),
		a3 = new V3(),
		b3 = new V3(),
		c3 = new V3(),
		inv = new THREE.Matrix4();
	const stand = Object.fromEntries(MOVES.bones.map((b) => [b.name, new Q4(...b.bind)])),
		hip = new V3(...MOVES.bones.find((b) => b.name === 'pelvis').pos);
	const rest = Object.fromEntries(MOVES.bones.map((b) => [b.name, new Q4(...b.quat)]));
	const ankle = MOVES.bones.find((b) => b.name === 'foot_l').world[1],
		S = {
			side: new Spring(0.28, 1),
			lean: new Spring(1.6, 0.75),
			bank: new Spring(1.5, 0.8),
			armL: new Spring(5, 0.75),
			armR: new Spring(5, 0.75),
			twist: new Spring(1.4, 0.7),
			headY: new Spring(0.9, 0.95),
			headP: new Spring(0.9, 0.95),
			sag: new Spring(1.1, 0.42)
		};
	const face = new V3(0, 0, 1).applyQuaternion(
		new Q4(...MOVES.bones.find((b) => b.name === 'Head').worldQ).invert()
	);
	const at = (phase, n) => {
		const x = (((phase % 1) + 1) % 1) * n,
			i = Math.floor(x) % n;
		return [i, (i + 1) % n, x - Math.floor(x)];
	};
	const gait = (g, phase, name, out) => {
		const [i, j, f] = at(phase, g.n),
			k = g.names.indexOf(name);
		return out.fromArray(g.rot[i][k]).slerp(q3.fromArray(g.rot[j][k]), f);
	};
	const gaitP = (g, phase, out) => {
		const [i, j, f] = at(phase, g.n);
		return out.fromArray(g.pelvis[i]).lerp(new V3().fromArray(g.pelvis[j]), f);
	};
	const clip = (c, t, name, out) => {
		const r = c.rot[name];
		if (!r) return out.copy(rest[name]);
		const x = ((t / c.duration) % 1) * (r.length - 1),
			i = Math.floor(x);
		return out.fromArray(r[i]).slerp(q3.fromArray(r[Math.min(r.length - 1, i + 1)]), x - i);
	};
	/** Turns a bone about an axis of the figure (x left, y up, z front), whatever its own frame. */
	const turn = (name, axis, angle) => {
		if (Math.abs(angle) < 1e-5) return;
		const b = bones[name];
		pw.identity();
		for (let o = b.parent; o && o !== root; o = o.parent) pw.premultiply(o.quaternion);
		tw.setFromAxisAngle(axis, angle);
		b.quaternion.premultiply(q3.copy(pw).invert().multiply(tw).multiply(pw));
	};
	const local = (b, out) => out.setFromMatrixPosition(b.matrixWorld).applyMatrix4(inv);
	/** Two bones to a place of the foot (figure space); the sole keeps its direction. */
	/** The sole flat on the ground, as in the bind pose. */
	const flatQ = Object.fromEntries(
		['foot_l', 'foot_r', 'ball_l', 'ball_r'].map((n) => [
			n,
			new Q4(...MOVES.bones.find((b) => b.name === n).worldQ)
		])
	);
	const flat = (s, w) => {
		if (w > 0)
			for (const n of [`foot_${s}`, `ball_${s}`]) {
				const o = bones[n],
					g = root.getWorldQuaternion(new Q4()).multiply(flatQ[n]);
				o.quaternion.slerp(o.parent.getWorldQuaternion(new Q4()).invert().multiply(g), w);
				o.updateMatrixWorld(true);
			}
	};
	const reach = (
		side,
		target,
		pole,
		names = [`thigh_${side}`, `calf_${side}`, `foot_${side}`],
		hold = true
	) => {
		inv.copy(root.matrixWorld).invert();
		const [th, ca, fo] = names.map((n) => bones[n]),
			h = local(th, new V3()),
			k = local(ca, new V3()),
			f = local(fo, new V3()),
			keep = fo.getWorldQuaternion(new Q4()),
			rq = root.getWorldQuaternion(new Q4());
		const L1 = h.distanceTo(k),
			L2 = k.distanceTo(f),
			d = new V3().subVectors(target, h),
			D = Math.min(d.length(), (L1 + L2) * 0.998);
		d.normalize();
		const al = (L1 * L1 - L2 * L2 + D * D) / (2 * D),
			p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize(),
			K = h
				.clone()
				.addScaledVector(d, al)
				.addScaledVector(p, Math.sqrt(Math.max(0, L1 * L1 - al * al))),
			F = h.clone().addScaledVector(d, D);
		const point = (bone, from, to) => {
			const w = bone.getWorldQuaternion(new Q4());
			w.premultiply(
				new Q4().setFromUnitVectors(
					from.normalize().applyQuaternion(rq),
					to.normalize().applyQuaternion(rq)
				)
			);
			bone.quaternion.copy(bone.parent.getWorldQuaternion(new Q4()).invert().multiply(w));
			bone.updateMatrixWorld(true);
		};
		point(th, k.clone().sub(h), K.clone().sub(h));
		const k2 = local(ca, new V3());
		point(ca, local(fo, new V3()).sub(k2), F.clone().sub(K));
		if (hold) fo.quaternion.copy(fo.parent.getWorldQuaternion(new Q4()).invert().multiply(keep));
		fo.updateMatrixWorld(true);
	};
	/**
	 * Sitting down, u = 0..1: the hips go back and down over feet that stay where they are, the right hand finds the ground,
	 * the right leg folds in; then the left arm comes to rest on the raised knee. Getting up runs the same way back.
	 */
	const seat = (st) => {
		const u = st.sit,
			w = smooth(0, 0.22, u),
			to = (a, b, c) => [a, b, c],
			K = (...k) => keyed(u, k),
			br = Math.sin(st.t * 1.35) * smooth(0.8, 1, u),
			hipsNow = new V3(),
			feet = [];
		const lean = K([0, 0], [0.42, 0.72], [0.72, 0.42], [1, -0.16]);
		turn('pelvis', X, lean * 0.62 + st.sag * 0.3);
		turn('spine_01', X, K([0, 0], [0.42, 0.1], [1, 0.17]) + lean * 0.2);
		turn('spine_02', X, K([0, 0], [0.42, 0.06], [1, 0.16]) + st.sag * 0.4 - 0.012 * br);
		turn('spine_03', X, K([0, 0], [1, 0.1]) + st.sag * 0.3 - 0.01 * br);
		turn('spine_02', Y, K([0, 0], [0.6, -0.3], [1, -0.06]));
		turn('spine_02', Z, K([0, 0], [0.62, 0.16], [1, 0.02]));
		root.updateMatrixWorld(true);
		inv.copy(root.matrixWorld).invert();
		local(bones.pelvis, hipsNow);
		flat('l', 1);
		flat('r', 1);
		for (const s of ['l', 'r']) feet.push(local(bones[`foot_${s}`], new V3()).clone()); // where the standing feet are
		const py = K([0, hipsNow.y], [0.42, 0.4], [0.74, 0.155], [1, 0.128]) + 0.0025 * br,
			pz = K([0, hipsNow.z], [0.42, -0.21], [0.74, -0.37], [1, -0.42]);
		bones.pelvis.position.add(
			a3
				.set(-hipsNow.x * w, py - hipsNow.y, pz - hipsNow.z)
				.applyQuaternion(q1.copy(bones.root.quaternion).invert())
		);
		root.updateMatrixWorld(true);
		const foot = new V3(0.098, ankle, 0.012).lerp(feet[0], 1 - smooth(0.0, 0.3, u));
		reach('l', foot, new V3(lerp(0.12, 0.2, u), 0.25 * u, 1));
		const f = smooth(0.45, 0.95, u),
			side = new V3(-0.088, ankle, -0.012)
				.lerp(feet[1], 1 - smooth(0.0, 0.3, u))
				.lerp(b3.set(-0.005, 0.086, -0.085), f);
		side.y += 0.05 * Math.sin(Math.PI * f);
		turn('foot_r', Z, -0.95 * f);
		turn('foot_r', Y, 1.15 * f);
		bones.foot_r.updateMatrixWorld(true);
		reach('r', side, new V3(lerp(-0.12, -1, f), 0.06 * f, lerp(1, 0.5, f)));
		// Arms: right hand to the ground and then to the shin, left wrist over the knee.
		inv.copy(root.matrixWorld).invert();
		const knee = local(bones.calf_l, new V3()).clone(),
			shin = local(bones.calf_r, new V3()).clone().lerp(local(bones.foot_r, new V3()), 0.62);
		const arm = (k, goal, pole, kk) => {
			const n = [`upperarm_${k}`, `lowerarm_${k}`, `hand_${k}`],
				now = local(bones[n[2]], new V3()).clone();
			reach(k, now.lerp(goal, kk), pole, n, false);
		};
		const down = smooth(0.22, 0.58, u),
			rest = smooth(0.74, 1, u);
		arm(
			'r',
			new V3(-0.33, 0.135, -0.46).lerp(shin.add(b3.set(-0.01, 0.1, -0.02)), rest),
			new V3(-1, 0.1, -0.5),
			down
		);
		arm(
			'l',
			new V3(0.2, 0.5, 0.02).lerp(
				knee.clone().add(b3.set(-0.035, 0.05 + 0.002 * br, 0.085)),
				smooth(0.4, 0.95, u)
			),
			new V3(0.55, -1, -0.35),
			smooth(0.12, 0.6, u)
		);
		turn('hand_l', X, 0.55 * rest);
		turn('hand_r', X, -0.7 * down * (1 - rest) + 0.25 * rest);
		root.updateMatrixWorld(true);
		// The head keeps its own level through all of this.
		for (let i = 0; i < 2; i++) {
			const g = a3.copy(face).applyQuaternion(bones.Head.getWorldQuaternion(q1)),
				e =
					K([0, 0.1], [0.42, 0.42], [0.8, 0.2], [1, 0.02]) -
					st.headP -
					Math.atan2(-g.y, Math.hypot(g.x, g.z));
			turn(i ? 'Head' : 'neck_01', X, clamp(e, -0.6, 0.6) * (i ? 1 : 0.45));
			bones.neck_01.updateMatrixWorld(true);
		}
	};
	return (st, dt, accel) => {
		const { speed, rate, t } = st,
			run = smooth(2.0, 3.7, speed),
			move = smooth(0.04, 0.55, speed),
			still = 1 - move;
		const stride = lerp(G.Walk.stride, G.Jog.stride, run) * lerp(0.62, 1, smooth(0.1, 1.3, speed)),
			before = Math.floor(st.phase * 2);
		if (st.y <= 0) st.phase += (speed / stride) * dt;
		const now = Math.floor(st.phase * 2),
			step = now !== before && speed > 0.3 ? (now % 2 ? -1 : 1) : 0;
		st.sag = S.sag.to(st.sit > 0.8 ? 0.1 : 0, dt);
		for (const b of list) {
			const n = b.name;
			if (n === 'root') {
				b.quaternion.copy(rest.root);
				continue;
			}
			if (/^(thigh|calf|foot|ball|upperarm|lowerarm|hand)_/.test(n)) b.quaternion.copy(stand[n]);
			else clip(CL.Idle, t, n, b.quaternion);
			if (/_0[123]_[lr]$/.test(n)) b.quaternion.slerp(stand[n], 0.72 * still); // fingers open
			if (move > 0 && !/^(upperarm|lowerarm|hand)_/.test(n) && G.Walk.names.includes(n)) {
				gait(G.Walk, st.phase, n, q1);
				if (run > 0) q1.slerp(gait(G.Jog, st.phase, n, q2), run);
				b.quaternion.slerp(q1, move);
			}
		}
		const ip = CL.Idle.pelvis,
			x = ((t / CL.Idle.duration) % 1) * (ip.length - 1),
			i = Math.floor(x);
		a3.fromArray(ip[i])
			.lerp(b3.fromArray(ip[Math.min(ip.length - 1, i + 1)]), x - i)
			.sub(b3.fromArray(ip[0]))
			.multiplyScalar(0.5)
			.add(hip);
		gaitP(G.Walk, st.phase, b3);
		if (run > 0) b3.lerp(gaitP(G.Jog, st.phase, c3), run);
		bones.pelvis.position.copy(a3.lerp(b3, move));
		// Weight: lean into a start, back from a stop, into a turn; late and soft.
		const lean = S.lean.to(clamp(accel * 0.035, -0.16, 0.2), dt),
			bank = S.bank.to(clamp(rate * speed * 0.03, -0.22, 0.22), dt),
			twist = S.twist.to(clamp(rate * 0.1, -0.35, 0.35), dt);
		turn('pelvis', X, lean * 0.5);
		turn('pelvis', Z, -bank * 0.55);
		turn('spine_01', X, lean * 0.35);
		turn('spine_02', Z, -bank * 0.3);
		turn('spine_02', Y, twist * 0.35);
		turn('spine_03', Y, twist * 0.35);
		// Breath.
		const br = Math.sin(t * 1.55);
		turn('spine_02', X, -0.012 * br * (0.5 + 0.5 * still));
		turn('clavicle_l', Z, 0.018 * br * still);
		turn('clavicle_r', Z, -0.018 * br * still);
		// Arms hang from the shoulder and swing as weights, opposite to the legs: first laid beside the body,
		// then the elbow closes (its hinge looks a little inward, so the fists pass before the ribs), then the shoulder swings.
		const ph = st.phase * TAU,
			amp = move * lerp(0.36, 0.6, run),
			sl = S.armL.to(-Math.cos(ph + 0.2) * amp, dt),
			sr = S.armR.to(Math.cos(ph + 0.2) * amp, dt);
		for (const [k, g, sw] of [
			['l', 1, sl],
			['r', -1, sr]
		]) {
			const out = 0.17 * still + 0.11 * (move - run) + 0.13 * run,
				hug = 0.3 * move - 0.08 * run,
				fore = clamp(sw / Math.max(amp, 0.01), -1, 1);
			turn(`upperarm_${k}`, Z, g * (out - 0.62));
			turn(`lowerarm_${k}`, Z, g * 0.03);
			turn(
				`lowerarm_${k}`,
				ax.set(Math.cos(hug), 0, g * Math.sin(hug)),
				-(0.18 * still + (move - run) * (0.3 + 0.16 * fore) + run * (1.44 + 0.18 * fore))
			);
			turn(`upperarm_${k}`, X, -sw + 0.06 * (move - run) + 0.1 * run - lean * 0.8);
			turn(`clavicle_${k}`, Y, -g * sw * 0.16);
		}
		// Off the ground.
		if (st.air > 0.01) {
			const a = st.air,
				up = clamp(st.vy / 4, -1, 1);
			turn('thigh_l', X, -a * (0.55 + 0.25 * up));
			turn('calf_l', X, a * (0.85 + 0.2 * up));
			turn('thigh_r', X, a * (0.1 - 0.1 * up));
			turn('calf_r', X, a * 0.55);
			turn('foot_l', X, a * 0.35);
			turn('foot_r', X, a * 0.5);
			turn('upperarm_l', Z, a * (0.45 - 0.25 * up));
			turn('upperarm_r', Z, -a * (0.45 - 0.25 * up));
			turn('spine_02', X, a * 0.08 * up);
		}
		// Head: steadies itself, leads a turn, looks about when standing.
		if ((st.lookIn -= dt) < 0) {
			st.lookIn = 2.2 + 3.5 * rand();
			st.look = (rand() - 0.5) * 1.15;
			st.lookUp = (rand() - 0.6) * 0.22;
		}
		const hy = S.headY.to(still > 0.5 ? (st.watch ?? st.look) : clamp(rate * 0.16, -0.5, 0.5), dt),
			hp = S.headP.to(
				(still > 0.5 ? (st.watch === undefined ? st.lookUp : st.watchUp) : 0) + lean * 0.7,
				dt
			);
		st.headP = hp;
		turn('neck_01', Y, hy * 0.4);
		turn('Head', Y, hy * 0.6);
		turn('neck_01', X, -hp * 0.4);
		turn('Head', X, -hp * 0.6);
		turn('Head', Z, bank * 0.5 - hy * 0.06);
		// Standing, the weight rests on one leg, and now and then changes over.
		const side = S.side.to(Math.sin(t * 0.23) > 0 ? 1 : -1, dt) * still;
		turn('pelvis', Z, side * 0.035);
		turn('spine_01', Z, -side * 0.05);
		turn('neck_01', Z, side * 0.03);
		bones.pelvis.position.x += side * 0.018 * still;
		const sunk = st.dip - 0.006 * still + 0.005 * (move - run) * (1 - st.air); // walking, the knees straighten more than the tables do
		turn('spine_02', X, -0.055 * (move - run) - 0.07 * still);
		turn('neck_01', X, -0.16 * still - 0.06 * (move - run));
		turn('Head', X, 0.13 * still + 0.05 * (move - run));
		root.updateMatrixWorld(true);
		// The gaze stays level, a little down, whatever the trunk does: the chin keeps to the collar.
		{
			const f = a3.copy(face).applyQuaternion(bones.Head.getWorldQuaternion(q1)),
				now = Math.atan2(-f.y, Math.hypot(f.x, f.z)),
				want = 0.1 * still + 0.13 * (move - run) + 0.1 * run - hp;
			turn('Head', X, clamp(want - now, -0.5, 0.5) * 0.9);
			root.updateMatrixWorld(true);
		}
		// Knees give: before a jump and after a landing.
		if (Math.abs(sunk) > 0.002 && !st.sit) {
			for (const s of ['l', 'r']) flat(s, still * (1 - st.air));
			inv.copy(root.matrixWorld).invert();
			const want = ['l', 'r'].map((s, k) => {
				const f = local(bones[`foot_${s}`], new V3()),
					g = k ? -1 : 1;
				return f.lerp(
					b3.set(g * 0.082, ankle, side * g > 0 ? -0.045 : -0.005),
					still * (1 - st.air)
				);
			});
			bones.pelvis.position.add(
				a3.set(0, sunk, 0).applyQuaternion(q1.copy(bones.root.quaternion).invert())
			);
			root.updateMatrixWorld(true);
			['l', 'r'].forEach((s, k) => reach(s, want[k], new V3(k ? -0.12 : 0.12, 0, 1)));
		}
		if (st.sit > 0) seat(st, still);
		return step;
	};
}

/** The body is packed (gzip); a server that unpacks it on the way is fine too. */
async function unpack(url) {
	const raw = await (await fetch(url)).arrayBuffer(),
		b = new Uint8Array(raw, 0, 2);
	return b[0] === 0x1f && b[1] === 0x8b
		? new Response(
				new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))
			).arrayBuffer()
		: raw;
}

export async function createWanderer({ noise, time }) {
	const { root, bones, list, skeleton, bind, geometry, collar } = await loadBody(),
		rand = seeded(11);
	const common = {
		uGrain: { value: noise },
		uTime: time,
		uKey: { value: new V3(0, 0.6, 0.8) },
		uKeyCol: { value: new THREE.Color(1, 1, 1) },
		uFill: { value: new THREE.Color(0.2, 0.2, 0.2) },
		uRim: { value: new THREE.Color(0.3, 0.3, 0.3) }
	};
	const face = new THREE.CanvasTexture(drawFace());
	face.anisotropy = 8;
	face.premultiplyAlpha = true;

	// Cloak: hung round the base of the cowl, open at the front, a little toward the left.
	const A0 = -163,
		A1 = 171,
		ring = [];
	for (let i = 0; i < NU; i++) {
		const a = lerp(A0, A1, i / (NU - 1)) * (Math.PI / 180);
		ring.push([-Math.sin(a) * 0.122, 1.298 + 0.014 * Math.cos(a), -0.012 - Math.cos(a) * 0.12]);
	}
	const length = (s) =>
		0.84 + 0.36 * Math.pow(Math.max(0, Math.cos((lerp(A0, A1, s) * Math.PI) / 360)), 1.1);
	const cloak = new Cloak(ring, length, 4.1),
		spineInv = bind.spine_03.clone().invert(),
		ringL = ring.map((p) => new V3(...p).applyMatrix4(spineInv)),
		pins = new Float32Array(NU * 3);
	const floats = (data, w, h) => {
		const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
		t.needsUpdate = true;
		return t;
	};
	const clothT = floats(cloak.tex, NU, NV),
		mask = new THREE.CanvasTexture(cloakMask(rand));
	mask.flipY = false;
	mask.anisotropy = 8;
	const clothG = new THREE.PlaneGeometry(1, 1, (NU - 1) * 4, (NV - 1) * 4);
	const hair = new Hair(comb(rand)),
		chainT = floats(hair.tex, NODES, hair.n),
		hairG = hairGeometry(hair.locks);

	// Halo of four-pointed stars, and the pendant.
	const starG = (pts) => {
		const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2, 2));
		g.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(pts.flat()), 3));
		g.setAttribute(
			'aSeed',
			new THREE.InstancedBufferAttribute(
				Float32Array.from(pts, (_, i) => (i % 3 ? 0.15 : 1)),
				1
			)
		);
		g.instanceCount = pts.length;
		return g;
	};
	const haloG = starG(
			Array.from({ length: 12 }, (_, i) => [
				Math.cos((i / 12) * TAU) * 0.165,
				0,
				Math.sin((i / 12) * TAU) * 0.165
			])
		),
		pinG = starG([[0, 0, 0]]),
		halo = new THREE.Object3D(),
		pin = new THREE.Object3D();

	const own = {
		uJawA: { value: new THREE.Vector4() },
		uJawB: { value: new THREE.Vector4() },
		uFace: { value: face },
		uBlink: { value: 0 },
		uHeadY: { value: bind.Head.elements[13] },
		uCloth: { value: clothT },
		uMask: { value: mask },
		uStars: { value: 1 },
		uChain: { value: chainT },
		uHead: { value: new V3() },
		uHairCol: { value: new THREE.Color(0.97, 0.97, 1.0) },
		uStarCol: { value: new THREE.Color(1.25, 0.98, 0.52) }
	};
	const group = new THREE.Group(),
		nearReal = { value: 0 };
	group.add(root);
	const make = (flip) => {
		const g = new THREE.Group(),
			u = {
				...common,
				...own,
				uFlip: { value: flip },
				uNear: flip < 0 ? { value: 2 } : nearReal,
				uFade: { value: 1 }
			};
		const mat = (vertexShader, fragmentShader, extra, more) =>
			new THREE.ShaderMaterial({
				uniforms: { ...u, ...extra },
				vertexShader,
				fragmentShader,
				side: THREE.DoubleSide,
				transparent: true,
				...more
			});
		const star = (size, solid) =>
			mat(
				STAR_V,
				STAR_F,
				{ uSize: { value: size }, uSolid: { value: solid } },
				{ depthWrite: false }
			);
		const body = new THREE.SkinnedMesh(geometry, mat(BODY_V, BODY_F));
		body.bind(skeleton, new THREE.Matrix4());
		const o = {
			group: g,
			fade: u.uFade,
			body,
			cloth: new THREE.Mesh(clothG, mat(CLOAK_V, CLOAK_F)),
			locks: new THREE.Mesh(hairG, mat(HAIR_V, HAIR_F)),
			halo: new THREE.Mesh(haloG, star(0.017, 0)),
			pin: new THREE.Mesh(pinG, star(0.026, 0.6))
		};
		for (const k of ['body', 'cloth', 'locks', 'halo', 'pin']) {
			const m = o[k];
			m.frustumCulled = false;
			m.renderOrder = (flip < 0 ? 6 : 8) + (k === 'halo' || k === 'pin' ? 0.5 : 0);
			(k === 'body' ? root : g).add(m);
		}
		o.halo.matrixAutoUpdate = o.pin.matrixAutoUpdate = false;
		group.add(g);
		return o;
	};
	const real = make(1),
		image = make(-1),
		pose = mover(root, bones, list, rand);

	const st = {
		phase: 0,
		speed: 0,
		rate: 0,
		air: 0,
		y: 0,
		vy: 0,
		t: 0,
		dip: 0,
		crouch: 0,
		yWas: 0,
		heading: 0,
		blink: 2,
		look: 0,
		lookUp: 0,
		lookIn: 1,
		sit: 0,
		sitting: false,
		seen: 0,
		sag: 0,
		headP: 0,
		head: new V3(),
		headV: new V3(),
		warm: false,
		wind: [0, 0]
	};
	const dip = new Spring(3, 0.55),
		sway = [new Spring(1.6, 0.35), new Spring(1.9, 0.4), new Spring(1.6, 0.35)],
		a3 = new V3(),
		headC = new V3();
	const off = {},
		P = (n, p) =>
			new V3(...p)
				.applyMatrix4((off[n] ??= bind[n].clone().invert()))
				.applyMatrix4(bones[n].matrixWorld)
				.toArray();
	/** The solid body under the cloth. Points are given in the bind pose and carried by their bone. */
	const solids = () => {
		const c = [],
			at = (n) => bind[n].elements.slice(12, 15),
			add = (n1, p1, n2, p2, ra, rb) => c.push({ a: P(n1, p1), b: P(n2, p2), ra, rb });
		for (const s of [1, -1]) {
			const k = s > 0 ? 'l' : 'r',
				th = `thigh_${k}`,
				ca = `calf_${k}`,
				fo = `foot_${k}`,
				up = `upperarm_${k}`,
				lo = `lowerarm_${k}`,
				ha = `hand_${k}`,
				f = at(fo),
				u = at(up),
				h = at(ha);
			add('spine_03', [s * 0.052, 1.2, -0.02], 'spine_01', [s * 0.035, 0.98, -0.02], 0.092, 0.088);
			add('spine_01', [s * 0.035, 0.98, -0.02], 'pelvis', [s * 0.05, 0.82, -0.024], 0.092, 0.126);
			add('spine_03', [s * 0.05, 1.235, -0.03], up, [u[0], u[1] - 0.004, u[2]], 0.07, 0.06);
			add(up, u, lo, at(lo), 0.06, 0.054);
			add(lo, at(lo), ha, h, 0.054, 0.048);
			add(ha, h, `middle_02_${k}`, at(`middle_02_${k}`), 0.066, 0.056);
			add(ha, h, `thumb_03_${k}`, at(`thumb_03_${k}`), 0.056, 0.04);
			add(th, at(th), ca, at(ca), 0.116, 0.082);
			add(ca, at(ca), ca, [f[0], f[1] + 0.04, f[2]], 0.078, 0.07);
			add(fo, [f[0], 0.07, f[2]], fo, [f[0], 0.055, f[2] + 0.12], 0.055, 0.045);
		}
		// The collar: without it the cloth would slide over the neck to the other side.
		add('spine_03', [0, 1.21, -0.018], 'neck_01', [0, 1.4, -0.006], 0.112, 0.1);
		{
			const h = P('Head', [0, bind.Head.elements[13] + 0.13, -0.012]);
			c.push({ a: h, b: [h[0], h[1] - 0.06, h[2]], ra: 0.15, rb: 0.138 });
		} // and the head: a cloak thrown forward slides off the hair
		return c;
	};
	/** Gusts travel with the wind and are calmer near the ground. */
	const air = (x, y, z) => {
		const t = st.t,
			[wx, wz] = st.wind,
			g =
				0.72 +
				0.3 * Math.sin(t * 0.55 - (x * wx + z * wz) * 0.5) +
				0.2 * Math.sin(t * 1.27 + x * 0.9 + y * 1.3) +
				0.1 * Math.sin(t * 2.3 + z * 2.1 - y * 2),
			k = g * (0.55 + 0.45 * Math.min(1, y));
		if (st.puff > 0.01) {
			const dx = x - root.position.x,
				dz = z - root.position.z + 0,
				l = Math.hypot(dx, dz) || 1,
				p = 2.6 * st.puff * smooth(0.95, 0.35, y) * smooth(1.1, 0.6, l);
			return [wx * k + (dx / l) * p, 0.35 * p, wz * k + (dz / l) * p];
		}
		return [wx * k, 0.1 * Math.sin(t * 0.9 + x * 2 + z) * Math.hypot(wx, wz), wz * k];
	};

	return {
		group,
		root,
		bones,
		state: st,
		cloak,
		hair,
		real,
		image,
		/** Sits down or gets up (no argument: the other one). */
		sit(on = !st.sitting) {
			if (st.y <= 0 && !st.crouch) st.sitting = on;
		},
		/** 0 standing .. 1 seated; `rest` follows much later, for the camera and the sound. */
		get seated() {
			return st.sit;
		},
		get rest() {
			return st.seen;
		},
		jump() {
			if (st.y <= 0 && !st.crouch && !st.sit) st.crouch = 0.13;
		},
		/** mirror: also draw the image in the floor (fade: how strong). */
		light({ key, keyCol, fill, rim, mirror = false, fade = 0.42 }) {
			common.uKey.value.set(...key).normalize();
			common.uKeyCol.value.setRGB(...keyCol);
			common.uFill.value.setRGB(...fill);
			common.uRim.value.setRGB(...rim);
			image.group.visible = image.body.visible = mirror;
			nearReal.value = mirror ? 1 : 0;
			image.fade.value = fade;
		},
		get halo() {
			return real.halo.visible;
		},
		set halo(on) {
			real.halo.visible = image.halo.visible = on;
		},
		reset() {
			st.warm = false;
		},
		/** One frame. wind in metres per second, eye = camera. Returns 1 / -1 when the left / right foot lands. */
		update(dt, { x, z, heading, speed, windX = 0, windZ = 0, eye }) {
			dt = clamp(dt, 1e-4, 0.05);
			st.t += dt;
			st.wind[0] = windX;
			st.wind[1] = windZ;
			const accel = st.warm ? clamp((speed - st.speed) / dt, -12, 12) : 0,
				dh = Math.atan2(Math.sin(heading - st.heading), Math.cos(heading - st.heading));
			st.speed = speed;
			st.heading = heading;
			st.rate = st.warm ? ease(st.rate, clamp(dh / dt, -8, 8), 9, dt) : 0;
			if (st.crouch) {
				st.crouch -= dt;
				if (st.crouch <= 0) {
					st.crouch = 0;
					st.vy = 3.6;
					st.y = 0.001;
				}
			}
			if (st.y > 0) {
				st.vy -= 9.81 * dt;
				st.y += st.vy * dt;
				if (st.y <= 0) {
					st.y = 0;
					st.vy = 0;
					dip.v -= 1.1;
					st.landed = true;
				}
			}
			st.air = ease(st.air, st.y > 0 ? 1 : 0, st.y > 0 ? 9 : 13, dt);
			st.dip = dip.to(st.crouch ? -0.17 : 0, dt);
			root.position.set(x, st.y, z);
			root.rotation.y = heading;
			// Standing still, the eyes find whoever looks from the front.
			st.watch = undefined;
			if (eye && speed < 0.2 && st.warm) {
				a3.copy(eye).sub(st.head).applyAxisAngle(Y, -heading);
				const yaw = Math.atan2(a3.x, a3.z);
				if (Math.abs(yaw) < 1.15) {
					st.watch = yaw * 0.75;
					st.watchUp = clamp(Math.atan2(a3.y, Math.hypot(a3.x, a3.z)), -0.35, 0.35) * 0.7;
				}
			}
			// Slowly down, quicker up; the cloak fills with air on the way and then spreads on the ground.
			const was = st.sit;
			st.sit = clamp(st.sit + (st.sitting ? dt / 2.5 : -dt / 1.5), 0, 1);
			st.seen = ease(st.seen, st.sitting && st.sit > 0.7 ? 1 : 0, st.sitting ? 0.35 : 1.6, dt);
			st.puff = ease(st.puff ?? 0, st.sit > was ? 1 : 0, st.sit > was ? 4 : 1.2, dt);
			const step = pose(st, dt, accel);
			ringL.forEach((p, i) =>
				a3
					.copy(p)
					.applyMatrix4(bones.spine_03.matrixWorld)
					.toArray(pins, i * 3)
			);
			headC.set(0, 0.15, -0.009).applyMatrix4(bones.Head.matrixWorld);
			if (st.warm) st.headV.lerp(a3.subVectors(headC, st.head).divideScalar(dt), 0.5);
			else st.headV.set(0, 0, 0);
			st.head.copy(headC);
			own.uHead.value.copy(headC);
			hair.collar = collar;
			collar.m = bones.neck_01.matrixWorld.elements;
			a3.set(0, 0.078, 0.022).applyMatrix4(bones.Head.matrixWorld);
			own.uJawA.value.set(a3.x, a3.y, a3.z, 0.088);
			a3.set(0, 0.03, 0.08).applyMatrix4(bones.Head.matrixWorld);
			own.uJawB.value.set(a3.x, a3.y, a3.z, 0.03);
			hair.hv = st.headV.toArray();
			const caps = solids(),
				pt = (n, p) => P(n, p ?? bind[n].elements.slice(12, 15)),
				belly = pt('spine_01'),
				hips = pt('pelvis');
			cloak.setWebs(
				['l', 'r'].flatMap((k) => {
					const e = pt(`lowerarm_${k}`),
						h = pt(`middle_03_${k}`);
					return [
						[...pt(`upperarm_${k}`), ...e, ...belly],
						[...e, ...h, ...hips]
					];
				})
			);
			cloak.axis = [pt('spine_03'), hips];
			if (!st.warm) {
				cloak.reset(pins, caps, [x, 0, z]);
				hair.fresh = true;
				st.warm = true;
			}
			cloak.lift((st.y - st.yWas) * 0.92);
			st.yWas = st.y;
			cloak.step(dt, pins, caps, air, clamp(Math.round(dt * 480), 3, 16));
			cloak.write();
			clothT.needsUpdate = true;
			own.uStars.value = ease(
				own.uStars.value,
				0.1 + 0.75 * clamp(speed / SPEED.run + st.air * 0.6, 0, 1),
				1.6,
				dt
			);
			hair.step(dt, bones.Head.matrixWorld.elements, air, st.head.toArray(), 0.093);
			chainT.needsUpdate = true;
			// The halo floats after the head.
			const hx = sway[0].to(clamp(-st.headV.x * 0.02, -0.12, 0.12), dt),
				hh = sway[1].to(clamp(-st.headV.y * 0.03, -0.06, 0.06), dt),
				hz = sway[2].to(clamp(-st.headV.z * 0.02, -0.12, 0.12), dt);
			halo.position.set(
				headC.x + hx,
				headC.y + 0.205 + hh + 0.006 * Math.sin(st.t * 1.1),
				headC.z + hz
			);
			halo.rotation.set(0.24 + hz * 1.6, st.t * 0.16, -0.1 - hx * 1.6);
			halo.updateMatrix();
			pin.position.fromArray(P('spine_03', [0.012, 1.248, 0.15]));
			pin.updateMatrix();
			for (const o of [real, image]) {
				o.halo.matrix.copy(halo.matrix);
				o.pin.matrix.copy(pin.matrix);
				o.halo.matrixWorldNeedsUpdate = o.pin.matrixWorldNeedsUpdate = true;
			}
			if ((st.blink -= dt) < -0.13) st.blink = 1.8 + 4 * rand();
			own.uBlink.value = st.blink < 0 ? Math.sin((-st.blink / 0.13) * Math.PI) : 0;
			return step;
		}
	};
}
