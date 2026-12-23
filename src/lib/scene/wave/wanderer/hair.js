// @ts-nocheck
import * as THREE from 'three';
/**
 * Hair: about 340 locks, each a little chain of points that is pulled back to its combed place,
 * lags behind the head, and gives way to the air. Built around the crown as a stylist would: under layer,
 * sides and nape, fringe, then the loose ones on top.
 */
export const NODES = 8;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function comb(rand) {
	// Skull in head-bone space (model.py: head(), scaled 1.07).
	const C = V(0, 0.152, -0.009),
		R = V(0.0895, 0.1005, 0.1065),
		locks = [],
		D = Math.PI / 180,
		S = 40,
		r = (a, b) => a + (b - a) * rand();
	const crown = V(0.1, 0.9, -0.42).normalize();
	/**
	 * One lock: from its root it lies on the head, away from the crown, until the head curves in under it;
	 * from there it simply hangs, down to the height `end`. yaw 0 = front, el = where it grows (90 = top).
	 */
	const lock = (yaw, el, end, o = {}) => {
		const { lift = 0.01, width = 0.011, out = 0.1, tip = 0, side = 0, stiff = 1, leave = 8 } = o;
		const dir = (y, e) =>
				V(Math.sin(y * D) * Math.cos(e * D), Math.sin(e * D), Math.cos(y * D) * Math.cos(e * D)),
			root = dir(yaw, el).lerp(crown, 0.12).normalize();
		const at = (d, l) =>
				V(C.x + d.x * (R.x + l), C.y + d.y * (R.y + l + 0.014 * d.y * d.y), C.z + d.z * (R.z + l)),
			pts = [],
			lean = r(-1, 1) * side,
			turned = Math.abs(((yaw + lean * 26 + 540) % 360) - 180);
		if (turned < 50) end = Math.max(end, 0.092 + 0.02 * rand()); // nothing hangs before the mouth
		const down = dir(yaw + lean * 26, leave),
			n = Math.max(6, Math.round(root.angleTo(down) / 0.07));
		for (let i = 0; i <= n; i++) {
			const t = i / n;
			pts.push(
				at(
					root.clone().lerp(down, t).normalize(),
					lift * Math.min(1, 0.25 + t * 1.6) + 0.006 * Math.sin(Math.PI * t)
				)
			);
		}
		let p = pts[pts.length - 1].clone(),
			v = p
				.clone()
				.sub(pts[pts.length - 2])
				.normalize();
		const face = V(down.x, 0, down.z).normalize(),
			tan = V(face.z, 0, -face.x),
			step = 0.008;
		for (let i = 0; p.y > end && i < 60; i++) {
			const left = Math.min(1, Math.max(0, (p.y - end) / 0.05));
			v.lerp(
				V(0, -1, 0)
					.addScaledVector(face, out * 0.6 + tip * (1 - left))
					.addScaledVector(tan, lean * 0.22)
					.normalize(),
				0.16
			).normalize();
			p = p.clone().addScaledVector(v, step);
			pts.push(p);
		}
		// Even steps along the whole length.
		const acc = [0];
		for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + pts[i].distanceTo(pts[i - 1]));
		const len = acc[acc.length - 1],
			nodes = [];
		for (let k = 0, i = 0; k < NODES; k++) {
			const s = (k / (NODES - 1)) * len;
			while (i < pts.length - 2 && acc[i + 1] < s) i++;
			nodes.push(
				pts[i].clone().lerp(pts[i + 1], Math.min(1, (s - acc[i]) / (acc[i + 1] - acc[i] || 1)))
			);
		}
		// Below the jaw the hair lies outside the collar.
		for (const q of nodes)
			if (q.y < 0.062 && end < 0.055) {
				const R0 =
						q.y > -0.08
							? THREE.MathUtils.lerp(0.126, 0.138, (0.062 - q.y) / 0.142)
							: THREE.MathUtils.lerp(0.138, 0.185, Math.min(1, (-0.08 - q.y) / 0.14)),
					l = Math.hypot(q.x, q.z);
				if (l < R0) {
					q.x *= R0 / l;
					q.z *= R0 / l;
				}
			}
		locks.push({ nodes, width: width * r(0.75, 1.2), stiff, len, tone: rand() });
	};
	// Under layer: closes the head from the crown to the nape and the ears.
	for (let i = 0; i < 46; i++) {
		const yaw = 62 + (236 * i) / 45;
		lock(yaw + r(-3, 3), r(48, 66), r(-0.035, 0.005), {
			lift: 0.006,
			width: 0.0165,
			out: 0.02,
			side: 0.3
		});
	}
	// Middle and upper layers: uneven ends, tips turning out here and there.
	for (let i = 0; i < 54; i++) {
		const yaw = 58 + (244 * i) / 53;
		lock(yaw + r(-5, 5), r(55, 80), r(-0.045, 0.035), {
			lift: r(0.011, 0.016),
			width: 0.012,
			out: r(0, 0.22),
			tip: r(-0.3, 0.9),
			side: 0.6
		});
	}
	// Some stand off the head and turn out: a head that has seen wind.
	for (let i = 0; i < 34; i++)
		lock(r(40, 320), r(40, 84), r(0.0, 0.14), {
			lift: r(0.024, 0.036),
			width: r(0.005, 0.009),
			out: r(0.5, 1.1),
			tip: r(0.4, 2.2),
			side: 1.4,
			stiff: 0.8,
			leave: r(8, 34)
		});
	for (let i = 0; i < 46; i++) {
		const yaw = 50 + (260 * i) / 45;
		lock(yaw + r(-7, 7), r(66, 88), r(0.01, 0.085), {
			lift: r(0.017, 0.024),
			width: 0.01,
			out: r(0.05, 0.4),
			tip: r(0, 1.5),
			side: 0.9,
			stiff: 0.9
		});
	}
	// Fringe: falls to the eyes and between them, parted over the left one.
	for (let i = 0; i < 25; i++) {
		const yaw = -60 + (120 * i) / 24,
			part = 0.35 * Math.exp(-((yaw - 20) ** 2) / 60);
		lock(
			yaw + r(-3, 3) + part * 8 * Math.sign(yaw - 20),
			r(62, 78),
			0.1 + 0.02 * part + r(-0.012, 0.016) - (0.035 * Math.max(0, Math.abs(yaw) - 38)) / 22,
			{ lift: 0.011, width: 0.0105, out: 0.05, tip: r(-0.25, 0.1), side: 0.5, leave: 22 }
		);
	}
	for (let i = 0; i < 17; i++)
		lock(r(-54, 54), r(70, 86), r(0.095, 0.14), {
			lift: 0.017,
			width: 0.007,
			out: 0.1,
			tip: r(-0.2, 0.4),
			side: 1.0,
			leave: 24
		});
	// Long locks before the ears, down to the collar.
	for (const s of [-1, 1])
		for (let i = 0; i < 9; i++)
			lock(s * r(56, 84), r(56, 76), r(-0.03, 0.02), {
				lift: r(0.01, 0.018),
				width: r(0.006, 0.011),
				out: 0.02,
				tip: r(-0.4, 0.2),
				side: 0.5,
				stiff: 0.75,
				leave: 14
			});
	// Fine strands everywhere: they make the edge soft.
	for (let i = 0; i < 120; i++) {
		const yaw = r(0, 360),
			front = Math.abs(yaw - 180) > 128;
		lock(yaw, r(50, 88), front ? r(0.088, 0.145) : r(-0.06, 0.08), {
			lift: r(0.014, 0.034),
			width: r(0.0016, 0.0036),
			out: r(0, 0.7),
			tip: r(-0.4, 1.6),
			side: 1.8,
			stiff: 0.6,
			leave: front ? 24 : 8
		});
	}
	// A few that were never cut: they tell the wind.
	for (let i = 0; i < 12; i++)
		lock(r(125, 235), r(30, 60), r(-0.19, -0.09), {
			lift: 0.012,
			width: r(0.003, 0.0065),
			out: 0.06,
			tip: r(-0.2, 0.5),
			side: 0.6,
			stiff: 0.28
		});
	// One stray loop on top.
	locks.push({
		nodes: Array.from({ length: NODES }, (_, i) => {
			const t = i / (NODES - 1),
				a = t * 2.6;
			return V(
				0.012 + 0.046 * Math.sin(a),
				0.268 + 0.024 * Math.sin(a * 1.1) + 0.008 * t,
				-0.04 + 0.055 * t
			);
		}),
		width: 0.0052,
		stiff: 1,
		len: 0.14,
		tone: 0.9
	});
	return locks;
}

export class Hair {
	constructor(locks) {
		this.locks = locks;
		const n = (this.n = locks.length);
		this.count = n * NODES;
		this.rest = new Float32Array(this.count * 3);
		this.x = new Float32Array(this.count * 3);
		this.v = new Float32Array(this.count * 3);
		this.k = new Float32Array(this.count);
		this.seg = new Float32Array(this.count);
		this.far = new Float32Array(this.count);
		this.tex = new Float32Array(this.count * 4);
		locks.forEach((l, a) =>
			l.nodes.forEach((p, i) => {
				const q = a * NODES + i;
				p.toArray(this.rest, q * 3);
				this.k[q] = i < 3 ? -1 : l.stiff * [0, 0, 900, 620, 420, 290, 200, 145][i];
				this.far[q] = 0.011 * Math.max(0, i - 1) ** 1.15 * (l.stiff < 0.4 ? 3 : 1);
				this.seg[q] = i ? p.distanceTo(l.nodes[i - 1]) : 0;
			})
		);
		this.fresh = true;
	}
	/** m: the head's world matrix (elements). wind(x, y, z) as for the cloak. */
	step(dt, m, wind, centre, radius) {
		const { x, v, rest, k, seg } = this,
			sub = 2,
			h = dt / sub;
		for (let s = 0; s < sub; s++)
			for (let q = 0, a = 0; q < this.count; q++, a += 3) {
				const rx = rest[a],
					ry = rest[a + 1],
					rz = rest[a + 2],
					tx = m[0] * rx + m[4] * ry + m[8] * rz + m[12],
					ty = m[1] * rx + m[5] * ry + m[9] * rz + m[13],
					tz = m[2] * rx + m[6] * ry + m[10] * rz + m[14];
				if (this.fresh || k[q] < 0) {
					x[a] = tx;
					x[a + 1] = ty;
					x[a + 2] = tz;
					v[a] = v[a + 1] = v[a + 2] = 0;
					continue;
				}
				const W = wind(x[a], x[a + 1], x[a + 2]),
					c = 2 * 0.36 * Math.sqrt(k[q]),
					air = 3.4;
				// Damped against the air it moves through, pulled to its combed place.
				v[a] += ((tx - x[a]) * k[q] + (W[0] - v[a]) * air) * h;
				v[a + 1] += ((ty - x[a + 1]) * k[q] + (W[1] - v[a + 1]) * air) * h;
				v[a + 2] += ((tz - x[a + 2]) * k[q] + (W[2] - v[a + 2]) * air) * h;
				const f = Math.exp(-c * h);
				v[a] = v[a] * f + this.hv[0] * (1 - f);
				v[a + 1] = v[a + 1] * f + this.hv[1] * (1 - f);
				v[a + 2] = v[a + 2] * f + this.hv[2] * (1 - f);
				const ox = x[a],
					oy = x[a + 1],
					oz = x[a + 2];
				let nx = ox + v[a] * h,
					ny = oy + v[a + 1] * h,
					nz = oz + v[a + 2] * h;
				let dx = nx - x[a - 3],
					dy = ny - x[a - 2],
					dz = nz - x[a - 1],
					l = Math.hypot(dx, dy, dz) || 1e-6,
					g = seg[q] / l;
				nx = x[a - 3] + dx * g;
				ny = x[a - 2] + dy * g;
				nz = x[a - 1] + dz * g;
				dx = nx - centre[0];
				dy = ny - centre[1];
				dz = nz - centre[2];
				l = Math.hypot(dx, dy, dz);
				if (l < radius) {
					g = radius / l;
					nx = centre[0] + dx * g;
					ny = centre[1] + dy * g;
					nz = centre[2] + dz * g;
				}
				// No lock strays further from its combed place than its own weight allows.
				dx = nx - tx;
				dy = ny - ty;
				dz = nz - tz;
				l = Math.hypot(dx, dy, dz);
				const far = this.far[q];
				if (l > far) {
					g = far / l;
					nx = tx + dx * g;
					ny = ty + dy * g;
					nz = tz + dz * g;
				}
				const col = this.collar;
				if (col) {
					// The collar as it is: its outline by height and direction. The middle of the piece above must clear it too.
					const M = col.m;
					for (const u of [1, 0.5]) {
						const wx = x[a - 3] + (nx - x[a - 3]) * u - M[12],
							wy = x[a - 2] + (ny - x[a - 2]) * u - M[13],
							wz = x[a - 1] + (nz - x[a - 1]) * u - M[14];
						const cy = M[4] * wx + M[5] * wy + M[6] * wz;
						if (cy > col.top || cy < col.low) continue;
						const cx = M[0] * wx + M[1] * wy + M[2] * wz - col.cx,
							cz = M[8] * wx + M[9] * wy + M[10] * wz - col.cz,
							r = col.at(Math.atan2(cx, cz), cy),
							d = Math.hypot(cx, cz) || 1e-6;
						if (d < r) {
							const g = (r / d - 1) / u,
								px = cx * g,
								pz = cz * g;
							nx += M[0] * px + M[8] * pz;
							ny += M[1] * px + M[9] * pz;
							nz += M[2] * px + M[10] * pz;
						}
					}
				}
				v[a] = (nx - ox) / h;
				v[a + 1] = (ny - oy) / h;
				v[a + 2] = (nz - oz) / h;
				x[a] = nx;
				x[a + 1] = ny;
				x[a + 2] = nz;
			}
		this.fresh = false;
		// Drawn without corners: where the collar holds a lock back it bends, it does not crease.
		const { tex } = this,
			E = NODES - 1;
		for (let b = 0, o = 0; b < this.count * 3; b += NODES * 3)
			for (let i = 0; i < NODES; i++, o += 4)
				for (let d = 0; d < 3; d++) {
					const at = (j) => x[b + j * 3 + d];
					tex[o + d] =
						i < 2
							? at(i)
							: i === E
								? at(E) * 0.6 + (2 * at(E - 1) - at(E - 2)) * 0.4
								: i === E - 1
									? at(i) * 0.4 + (at(i - 1) + at(i + 1)) * 0.3
									: at(i) * 0.36 + (at(i - 1) + at(i + 1)) * 0.25 + (at(i - 2) + at(i + 2)) * 0.07;
				}
	}
}

/** One strip per lock: aT along it, aS across it (-1..1). The shader lays it over the chain. */
export function hairGeometry(locks) {
	const A = 2,
		S = 18,
		t = [],
		s = [],
		id = [],
		w = [],
		idx = [],
		tone = [];
	locks.forEach((l, k) => {
		const b = t.length;
		for (let i = 0; i <= S; i++)
			for (let j = 0; j <= A; j++) {
				t.push(i / S);
				s.push((j / A) * 2 - 1);
				id.push(k);
				w.push(l.width);
				tone.push(l.tone);
			}
		for (let i = 0; i < S; i++)
			for (let j = 0; j < A; j++) {
				const a = b + i * (A + 1) + j,
					c = a + A + 1;
				idx.push(a, c, a + 1, a + 1, c, c + 1);
			}
	});
	const g = new THREE.BufferGeometry(),
		at = new Float32Array(t.length * 3);
	t.forEach((x, i) => {
		at[i * 3] = x;
		at[i * 3 + 1] = s[i];
		at[i * 3 + 2] = id[i];
	});
	g.setAttribute('position', new THREE.BufferAttribute(at, 3));
	g.setAttribute('aWide', new THREE.Float32BufferAttribute(w, 1));
	g.setAttribute('aTone', new THREE.Float32BufferAttribute(tone, 1));
	g.setIndex(idx);
	return g;
}
