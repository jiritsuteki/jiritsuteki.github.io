// @ts-nocheck
/**
 * The cloak as cloth: particles with weight, held at the shoulders, resting on the body, moved by the air
 * (XPBD, small steps). Nothing here is a wave: every motion comes from gravity, the body or the wind.
 */
export const NU = 45,
	NV = 26;

export class Cloak {
	/** ring: NU points of the neckline (figure space, bind pose). len(s): length of the cloak at s = 0..1 along it. */
	constructor(ring, len, flare) {
		const n = (this.n = NU * NV);
		this.x = new Float32Array(n * 3);
		this.p = new Float32Array(n * 3);
		this.v = new Float32Array(n * 3);
		this.nor = new Float32Array(n * 3);
		this.w = new Float32Array(n).fill(1);
		this.w.fill(0, 0, NU);
		this.max = new Float32Array(n);
		this.tex = new Float32Array(n * 4);
		this.pinA = new Float32Array(NU * 3);
		this.pinB = new Float32Array(NU * 3);
		// The flat pattern: rest lengths along and across.
		const at = (i, j) => j * NU + i,
			I = [],
			J = [],
			L = [],
			C = [];
		const add = (a, b, l, c) => {
			I.push(a);
			J.push(b);
			L.push(l);
			C.push(c);
		};
		const gap = [];
		for (let i = 0; i < NU - 1; i++)
			gap.push(Math.hypot(...ring[i + 1].map((v, k) => v - ring[i][k])));
		const row = (i) => len(i / (NU - 1)) / (NV - 1),
			spread = (i, j) => gap[Math.min(i, NU - 2)] * (1 + flare * Math.pow(j / (NV - 1), 0.76));
		for (let j = 0; j < NV; j++)
			for (let i = 0; i < NU; i++) {
				this.max[at(i, j)] = row(i) * j * 1.015;
				if (j) add(at(i, j - 1), at(i, j), row(i), 0);
				if (i < NU - 1 && j) add(at(i, j), at(i + 1, j), spread(i, j), 0);
				if (j && i < NU - 1) {
					const d = Math.hypot(row(i), (spread(i, j) + spread(i, j - 1)) / 2);
					add(at(i, j - 1), at(i + 1, j), d, 4e-5);
					add(at(i + 1, j - 1), at(i, j), d, 4e-5);
				}
				if (j > 1) add(at(i, j - 2), at(i, j), row(i) * 2, 2.2e-4);
				if (i < NU - 2 && j) add(at(i, j), at(i + 2, j), spread(i, j) * 2, 1.6e-3);
			}
		this.I = Uint16Array.from(I);
		this.J = Uint16Array.from(J);
		this.L = Float32Array.from(L);
		this.C = Float32Array.from(C);
		// Cloth on the ground lies in thin layers, never in one plane.
		this.floor = Float32Array.from(
			{ length: n },
			(_, k) => 0.01 + 0.011 * (0.5 + 0.5 * Math.sin((k % NU) * 1.7 + Math.floor(k / NU) * 0.35))
		);
		this.ring = ring;
		this.len = len;
		this.caps = [];
		this.webs = [];
		this.axis = null;
		this.ready = false;
		this.least = new Float32Array(n);
		for (let j = 0; j < NV; j++)
			for (let i = 0; i < NU - 1; i++) this.least[at(i, j)] = 0.22 * spread(i, j);
	}
	/** Hangs the cloak straight from its pins, then lets it settle. */
	reset(pins, caps, centre) {
		this.pinA.set(pins);
		this.pinB.set(pins);
		this.setCaps(caps, true);
		for (let i = 0; i < NU; i++) {
			const x = pins[i * 3],
				y = pins[i * 3 + 1],
				z = pins[i * 3 + 2],
				dx = x - centre[0],
				dz = z - centre[2],
				l = Math.hypot(dx, dz) || 1,
				L = this.len(i / (NU - 1));
			// Thrown open like an umbrella above the shoulders: it then falls on them from outside, as a real one does.
			for (let j = 0; j < NV; j++) {
				const k = (j * NU + i) * 3,
					r = (j / (NV - 1)) * L * 0.96;
				this.x[k] = x + (dx / l) * r * 0.93;
				this.x[k + 1] = y + 0.012 * Math.min(1, j) - r * 0.36;
				this.x[k + 2] = z + (dz / l) * r * 0.93;
			}
		}
		this.v.fill(0);
		for (let s = 0; s < 200; s++) {
			this.step(1 / 60, pins, caps, () => [0, 0, 0], 6);
			const q = s < 140 ? 0.93 : 0.8;
			for (let k = 0; k < this.v.length; k++) this.v[k] *= q;
		}
		this.ready = true;
	}
	/** Carries the whole cloth up or down with the body (a jump): it keeps its weight, and only part of the jolt. */
	lift(dy) {
		for (let k = NU * 3 + 1; k < this.n * 3; k += 3) this.x[k] += dy;
		for (let k = 1; k < NU * 3; k += 3) this.pinB[k] += dy;
		for (const c of this.caps) {
			c.a[1] += dy;
			c.b[1] += dy;
		}
		for (const t of this.webs) for (let k = 1; k < 9; k += 3) t.q[k] += dy;
	}
	setCaps(caps, hard) {
		if (hard || this.caps.length !== caps.length)
			this.caps = caps.map((c) => ({
				a0: [...c.a],
				b0: [...c.b],
				a: [...c.a],
				b: [...c.b],
				ra: c.ra,
				rb: c.rb
			}));
		else
			caps.forEach((c, i) => {
				const q = this.caps[i];
				q.a0 = q.a;
				q.b0 = q.b;
				q.a = [...c.a];
				q.b = [...c.b];
			});
	}
	/** Thin solid sheets between each arm and the trunk (9 numbers = 3 corners): the cloth goes round the arm, never between. */
	setWebs(webs, r = 0.046) {
		if (this.webs.length !== webs.length)
			this.webs = webs.map((q) => ({ p: [...q], q: [...q], r }));
		else
			webs.forEach((q, i) => {
				const t = this.webs[i];
				t.p = t.q;
				t.q = [...q];
			});
	}
	/** Pushes x[k..] off a triangle with a thickness; share: how it is handed on when the point is the middle of two. */
	web(t, f) {
		const { x, p, n } = this,
			T = (this.tri ??= new Float64Array(9)),
			r = t.r;
		for (let k = 0; k < 9; k++) T[k] = t.p[k] + (t.q[k] - t.p[k]) * f;
		const ax = T[0],
			ay = T[1],
			az = T[2],
			bx = T[3],
			by = T[4],
			bz = T[5],
			cx = T[6],
			cy = T[7],
			cz = T[8],
			lx = Math.min(ax, bx, cx) - r,
			hx = Math.max(ax, bx, cx) + r,
			ly = Math.min(ay, by, cy) - r,
			hy = Math.max(ay, by, cy) + r,
			lz = Math.min(az, bz, cz) - r,
			hz = Math.max(az, bz, cz) + r;
		const ux = bx - ax,
			uy = by - ay,
			uz = bz - az,
			vx = cx - ax,
			vy = cy - ay,
			vz = cz - az,
			wx = cx - bx,
			wy = cy - by,
			wz = cz - bz,
			uu = ux * ux + uy * uy + uz * uz,
			vv = vx * vx + vy * vy + vz * vz,
			uv = ux * vx + uy * vy + uz * vz,
			ww = wx * wx + wy * wy + wz * wz,
			det = uu * vv - uv * uv || 1e-12;
		for (let m = NU; m < n; m++)
			for (let two = 0; two < 2; two++) {
				const k = m * 3,
					k2 = two && (m + 1) % NU ? k + 3 : k;
				if (two && k2 === k) continue;
				const X = (x[k] + x[k2]) / 2,
					Y = (x[k + 1] + x[k2 + 1]) / 2,
					Z = (x[k + 2] + x[k2 + 2]) / 2;
				if (X < lx || X > hx || Y < ly || Y > hy || Z < lz || Z > hz) continue;
				const px = X - ax,
					py = Y - ay,
					pz = Z - az,
					d1 = px * ux + py * uy + pz * uz,
					d2 = px * vx + py * vy + pz * vz;
				let s = (d1 * vv - d2 * uv) / det,
					q = (d2 * uu - d1 * uv) / det;
				if (s < 0 || q < 0 || s + q > 1) {
					// nearest of the three sides
					const c1 = (g) => (g < 0 ? 0 : g > 1 ? 1 : g),
						e = c1(d1 / uu),
						g = c1(d2 / vv),
						h = c1(((X - bx) * wx + (Y - by) * wy + (Z - bz) * wz) / ww),
						far = (S, Q) =>
							(px - ux * S - vx * Q) ** 2 +
							(py - uy * S - vy * Q) ** 2 +
							(pz - uz * S - vz * Q) ** 2,
						A = far(e, 0),
						B = far(0, g),
						C = far(1 - h, h);
					if (A <= B && A <= C) {
						s = e;
						q = 0;
					} else if (B <= C) {
						s = 0;
						q = g;
					} else {
						s = 1 - h;
						q = h;
					}
				}
				const dx = px - ux * s - vx * q,
					dy = py - uy * s - vy * q,
					dz = pz - uz * s - vz * q,
					l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
				if (l < r) {
					const g = r / l - 1;
					x[k] += dx * g;
					x[k + 1] += dy * g;
					x[k + 2] += dz * g;
					if (two) {
						x[k2] += dx * g;
						x[k2 + 1] += dy * g;
						x[k2 + 2] += dz * g;
					}
				}
			}
	}
	/** Folds stay pleats: going round the body, the next thread always lies further round. axis = [x, y, z] of chest and hips. */
	order(a, b) {
		const { x } = this,
			dy = b[1] - a[1] || -1e-3,
			gx = (b[0] - a[0]) / dy,
			gz = (b[2] - a[2]) / dy,
			low = Math.min(a[1], b[1]) - 0.2;
		for (let j = 2; j < NV; j++)
			for (let i = 0; i < NU - 1; i++) {
				const k = (j * NU + i) * 3,
					y = Math.min(a[1], Math.max(low, (x[k + 1] + x[k + 4]) / 2)) - a[1],
					rx = (x[k] + x[k + 3]) / 2 - a[0] - gx * y,
					rz = (x[k + 2] + x[k + 5]) / 2 - a[2] - gz * y,
					l = Math.hypot(rx, rz);
				if (l < 0.05) continue;
				const tx = rz / l,
					tz = -rx / l,
					miss = this.least[j * NU + i] - ((x[k + 3] - x[k]) * tx + (x[k + 5] - x[k + 2]) * tz);
				if (miss > 0) {
					const g = Math.min(miss, 0.02) * 0.2;
					x[k] -= tx * g;
					x[k + 2] -= tz * g;
					x[k + 3] += tx * g;
					x[k + 5] += tz * g;
				}
			}
	}
	step(dt, pins, caps, wind, sub = 8) {
		const { x, p, v, w, I, J, L, C, n, nor, max } = this,
			h = dt / sub,
			ih = 1 / h;
		this.pinA.set(this.pinB);
		this.pinB.set(pins);
		this.setCaps(caps);
		this.normals();
		// Air: what the moving cloth meets, pressed along its normal, with a little drag along it.
		for (let k = NU; k < n; k++) {
			const a = k * 3,
				W = wind(x[a], x[a + 1], x[a + 2]);
			const rx = W[0] - v[a],
				ry = (W[1] - v[a + 1]) * 0.7,
				rz = W[2] - v[a + 2],
				sp = Math.hypot(rx, ry, rz),
				d = rx * nor[a] + ry * nor[a + 1] + rz * nor[a + 2];
			const push = Math.max(-34, Math.min(34, 1.15 * d * sp + 1.1 * d)),
				drag = 0.16 + 0.05 * sp;
			v[a] += (nor[a] * push + rx * drag) * dt;
			v[a + 1] += (nor[a + 1] * push + ry * drag - 9.81) * dt;
			v[a + 2] += (nor[a + 2] * push + rz * drag) * dt;
		}
		const damp = Math.exp(-0.55 * h),
			m = I.length,
			aT = 1 / (h * h);
		for (let s = 1; s <= sub; s++) {
			const f = s / sub;
			for (let i = 0; i < NU * 3; i++)
				x[i] = p[i] = this.pinA[i] + (this.pinB[i] - this.pinA[i]) * f;
			for (let k = NU * 3; k < n * 3; k++) {
				p[k] = x[k];
				v[k] *= damp;
				x[k] += v[k] * h;
			}
			for (let c = 0; c < m; c++) {
				const i = I[c],
					j = J[c],
					a = i * 3,
					b = j * 3,
					wi = w[i],
					wj = w[j],
					dx = x[a] - x[b],
					dy = x[a + 1] - x[b + 1],
					dz = x[a + 2] - x[b + 2],
					l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
				const q = -(l - L[c]) / ((wi + wj + C[c] * aT) * l);
				x[a] += dx * q * wi;
				x[a + 1] += dy * q * wi;
				x[a + 2] += dz * q * wi;
				x[b] -= dx * q * wj;
				x[b + 1] -= dy * q * wj;
				x[b + 2] -= dz * q * wj;
			}
			// Never longer than its own thread back to the shoulder.
			for (let k = NU; k < n; k++) {
				const a = k * 3,
					b = (k % NU) * 3,
					dx = x[a] - x[b],
					dy = x[a + 1] - x[b + 1],
					dz = x[a + 2] - x[b + 2],
					l = Math.sqrt(dx * dx + dy * dy + dz * dz);
				if (l > max[k]) {
					const q = max[k] / l;
					x[a] = x[b] + dx * q;
					x[a + 1] = x[b + 1] + dy * q;
					x[a + 2] = x[b + 2] + dz * q;
				}
			}
			if (this.axis) this.order(this.axis[0], this.axis[1]);
			for (const t of this.webs) this.web(t, f);
			for (const c of this.caps) {
				const ax = c.a0[0] + (c.a[0] - c.a0[0]) * f,
					ay = c.a0[1] + (c.a[1] - c.a0[1]) * f,
					az = c.a0[2] + (c.a[2] - c.a0[2]) * f;
				const bx = c.b0[0] + (c.b[0] - c.b0[0]) * f - ax,
					by = c.b0[1] + (c.b[1] - c.b0[1]) * f - ay,
					bz = c.b0[2] + (c.b[2] - c.b0[2]) * f - az,
					bb = bx * bx + by * by + bz * bz || 1e-9,
					R = Math.max(c.ra, c.rb) + 0.001,
					dr = c.rb - c.ra;
				const lx = Math.min(ax, ax + bx) - R,
					hx = Math.max(ax, ax + bx) + R,
					ly = Math.min(ay, ay + by) - R,
					hy = Math.max(ay, ay + by) + R,
					lz = Math.min(az, az + bz) - R,
					hz = Math.max(az, az + bz) + R;
				for (let k = NU * 3; k < n * 3; k += 3) {
					const X = x[k],
						Y = x[k + 1],
						Z = x[k + 2];
					if (X < lx || X > hx || Y < ly || Y > hy || Z < lz || Z > hz) continue;
					let t = ((X - ax) * bx + (Y - ay) * by + (Z - az) * bz) / bb;
					t = t < 0 ? 0 : t > 1 ? 1 : t;
					const dx = X - ax - bx * t,
						dy = Y - ay - by * t,
						dz = Z - az - bz * t,
						l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6,
						r = c.ra + dr * t;
					if (l < r) {
						const q = r / l - 1;
						x[k] += dx * q;
						x[k + 1] += dy * q;
						x[k + 2] += dz * q; // cloth grips what it lies on
						p[k] += (x[k] - p[k]) * 0.12;
						p[k + 1] += (x[k + 1] - p[k + 1]) * 0.12;
						p[k + 2] += (x[k + 2] - p[k + 2]) * 0.12;
					}
				}
			}
			// Thrown about, the cloth may billow up to the neck but does not stand over the head.
			const roof = x[1] + 0.02;
			for (let k = NU * 3 + 1; k < n * 3; k += 3) if (x[k] > roof) x[k] -= (x[k] - roof) * 0.1;
			for (let k = NU * 3; k < n * 3; k += 3) {
				const floor = this.floor[k / 3];
				if (x[k + 1] < floor) {
					x[k + 1] = floor;
					p[k] += (x[k] - p[k]) * 0.5;
					p[k + 2] += (x[k + 2] - p[k + 2]) * 0.5;
				}
				for (let q = k; q < k + 3; q++) v[q] = (x[q] - p[q]) * ih;
				const s2 = v[k] * v[k] + v[k + 1] * v[k + 1] + v[k + 2] * v[k + 2];
				if (s2 > 196) {
					const q = 14 / Math.sqrt(s2);
					v[k] *= q;
					v[k + 1] *= q;
					v[k + 2] *= q;
				}
			}
		}
	}
	normals() {
		const { x, nor } = this;
		for (let j = 0; j < NV; j++)
			for (let i = 0; i < NU; i++) {
				const l = (j * NU + Math.max(0, i - 1)) * 3,
					r = (j * NU + Math.min(NU - 1, i + 1)) * 3,
					u = (Math.max(0, j - 1) * NU + i) * 3,
					d = (Math.min(NV - 1, j + 1) * NU + i) * 3,
					k = (j * NU + i) * 3;
				const ax = x[r] - x[l],
					ay = x[r + 1] - x[l + 1],
					az = x[r + 2] - x[l + 2],
					bx = x[d] - x[u],
					by = x[d + 1] - x[u + 1],
					bz = x[d + 2] - x[u + 2];
				const nx = ay * bz - az * by,
					ny = az * bx - ax * bz,
					nz = ax * by - ay * bx,
					q = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
				nor[k] = nx * q;
				nor[k + 1] = ny * q;
				nor[k + 2] = nz * q;
			}
	}
	write() {
		const { x, tex } = this;
		for (let k = 0, a = 0, b = 0; k < this.n; k++, a += 3, b += 4) {
			tex[b] = x[a];
			tex[b + 1] = x[a + 1];
			tex[b + 2] = x[a + 2];
		}
	}
}

/** The cloak's torn outline and loose threads: white = cloth. Across = along the neckline, down = along its length. */
export function cloakMask(rand, size = 2048) {
	const c = document.createElement('canvas');
	c.width = c.height = size;
	const g = c.getContext('2d'),
		N = 1024,
		hem = new Float32Array(N + 1);
	g.fillStyle = '#000';
	g.fillRect(0, 0, size, size);
	const wave = (x, f, s) =>
		Math.sin(x * f + s) * 0.5 +
		Math.sin(x * f * 2.3 + s * 1.7) * 0.3 +
		Math.sin(x * f * 5.1 + s * 2.9) * 0.2;
	for (let i = 0; i <= N; i++) {
		const u = i / N;
		hem[i] = 0.9 + 0.055 * wave(u, 19, 1) + 0.018 * wave(u, 83, 4) + 0.006 * wave(u, 420, 2);
	}
	// Tears: a slit that opens toward the hem; its sides end in points.
	for (let n = 0; n < 34; n++) {
		const at = rand(),
			deep = 0.05 + 0.34 * Math.pow(rand(), 2.4),
			wide = 0.004 + 0.016 * rand() + deep * 0.03,
			lean = (rand() - 0.5) * 0.4;
		for (let i = 0; i <= N; i++) {
			const q = (i / N - at) / wide,
				s = q < 0 ? 1 + q / (1 + lean) : 1 - q / (1 - lean);
			if (s > 0) hem[i] = Math.min(hem[i], 0.97 - deep * Math.pow(s, 0.55));
		}
	}
	g.fillStyle = '#fff';
	g.beginPath();
	g.moveTo(0, 0);
	const edge = (y, s) =>
		0.004 +
		0.006 * y * Math.max(0, wave(y, 17, s)) +
		0.02 * y * Math.pow(Math.max(0, wave(y, 31, s * 3)), 4) * y;
	for (let y = 0; y < 0.9; y += 0.01) g.lineTo(edge(y, 2) * size, y * size);
	for (let i = 8; i <= N - 8; i++)
		g.lineTo((i / N) * size, (hem[i] + (rand() - 0.5) * 0.003) * size);
	for (let y = 0.9; y > 0; y -= 0.01) g.lineTo((1 - edge(y, 7)) * size, y * size);
	g.lineTo(size, 0);
	g.fill();
	// A few threads and worn holes.
	g.strokeStyle = '#fff';
	g.lineCap = 'round';
	for (let n = 0; n < 90; n++) {
		const u = 0.02 + 0.96 * rand(),
			x = u * size,
			y = hem[(u * N) | 0] * size - 6,
			l = 20 + 120 * Math.pow(rand(), 2),
			d = (rand() - 0.5) * 40;
		g.lineWidth = 2 + rand() * 2.5;
		g.beginPath();
		g.moveTo(x, y);
		g.quadraticCurveTo(x + d * 0.2, y + l * 0.6, x + d, Math.min(size - 4, y + l));
		g.stroke();
	}
	g.fillStyle = '#000';
	for (let n = 0; n < 7; n++) {
		const x = size * (0.06 + 0.88 * rand()),
			y = size * (0.6 + 0.24 * rand()),
			r = 5 + rand() * 12;
		g.beginPath();
		for (let a = 0; a < 7; a++)
			g.lineTo(
				x + Math.cos(a * 0.9) * r * (0.5 + rand() * 0.8),
				y + Math.sin(a * 0.9) * r * 2.2 * (0.5 + rand() * 0.8)
			);
		g.fill();
	}
	return c;
}
