// @ts-nocheck
import * as THREE from 'three';

/** Shared by the wave's figure: the clock and the noise. */
export const U = { uTime: { value: 0 }, uNoise: { value: null } };

export function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Tileable value noise, four independent fractal fields. */
export function noiseTexture() {
	const N = 256,
		data = new Uint8Array(N * N * 4),
		r = rng(7);
	for (let ch = 0; ch < 4; ch++) {
		const sum = new Float32Array(N * N);
		let amp = 1,
			total = 0;
		for (let f = 4; f <= 128; f *= 2) {
			const g = Float32Array.from({ length: f * f }, () => r());
			for (let y = 0; y < N; y++)
				for (let x = 0; x < N; x++) {
					const u = (x / N) * f,
						v = (y / N) * f,
						i = Math.floor(u),
						j = Math.floor(v);
					const a = u - i,
						b = v - j,
						s = a * a * (3 - 2 * a),
						t = b * b * (3 - 2 * b);
					const q = (p, w) => g[(w % f) * f + (p % f)];
					sum[y * N + x] +=
						amp *
						((q(i, j) * (1 - s) + q(i + 1, j) * s) * (1 - t) +
							(q(i, j + 1) * (1 - s) + q(i + 1, j + 1) * s) * t);
				}
			total += amp;
			amp *= 0.55;
		}
		for (let k = 0; k < N * N; k++)
			data[k * 4 + ch] = Math.max(0, Math.min(255, ((sum[k] / total - 0.5) * 1.9 + 0.5) * 255));
	}
	const t = new THREE.DataTexture(data, N, N);
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	t.needsUpdate = true;
	return t;
}
