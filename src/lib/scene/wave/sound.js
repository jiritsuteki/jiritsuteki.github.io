// @ts-nocheck
// sound.js : one sound. A low breath of the place, and a plucked string under every step. All made here, no files.
// Every string is made once at the start, with its long hall already in it. While walking nothing heavy is computed, so a busy moment cannot tear the sound.
const SCALE = [0, 3, 5, 7, 10, 12, 15, 17],
	ROOT = 110,
	CHORD = [0, 7, 12, 15],
	RATE = 24000,
	LONG = 6.5,
	note = (s, up = 1) => ROOT * up * 2 ** (s / 12);
const NOTES = [
	...SCALE.map((s) => [note(s), 1.6]),
	...SCALE.map((s) => [note(s, 2), 1.6]),
	...CHORD.map((s) => [note(s), 4.5])
];
async function strings() {
	const oc = new OfflineAudioContext(2, RATE * LONG * NOTES.length, RATE),
		n = RATE * 5,
		ir = oc.createBuffer(2, n, RATE),
		wet = oc.createConvolver();
	for (let c = 0; c < 2; c++) {
		const d = ir.getChannelData(c);
		let y = 0;
		for (let i = 0; i < n; i++) {
			const e = i / n;
			y += (Math.random() * 2 - 1 - y) * (0.72 - 0.54 * e);
			d[i] = y * Math.pow(1 - e, 2.6) * Math.min(1, i / 450);
		}
	}
	wet.buffer = ir;
	const w = oc.createGain(),
		dry = oc.createGain();
	w.gain.value = 0.9;
	dry.gain.value = 0.35;
	wet.connect(w).connect(oc.destination);
	dry.connect(oc.destination);
	NOTES.forEach(([f, long], k) => {
		const t = k * LONG + 0.01;
		for (const [m, a, d] of [
			[1, 1, long],
			[2.003, 0.34, long * 0.55],
			[3.01, 0.12, long * 0.3]
		]) {
			const o = oc.createOscillator(),
				e = oc.createGain();
			o.frequency.value = f * m;
			e.gain.setValueAtTime(0, t);
			e.gain.linearRampToValueAtTime(a, t + 0.018);
			e.gain.exponentialRampToValueAtTime(1e-4, t + d);
			e.gain.linearRampToValueAtTime(0, t + d + 0.03);
			o.connect(e);
			e.connect(wet);
			e.connect(dry);
			o.start(t);
			o.stop(t + d + 0.05);
		}
	});
	return oc.startRendering();
}
export function createSound() {
	let ac = null,
		meter,
		out,
		bed,
		heart,
		bank = null,
		k = 0,
		on = true,
		was = -1,
		wind = null,
		band = null,
		w0 = -1,
		still = 0,
		voices = [],
		made = null,
		loud = 1,
		nap = 0;
	/** The strings may be made long before the first sound is allowed. */
	const prepare = () => (made ??= strings()),
		full = () => (on ? LEVEL * loud : 0);
	const glide = (p, v, tau, t = ac.currentTime) => {
		p.cancelScheduledValues(t);
		p.setTargetAtTime(v, t, tau);
	};
	const start = async (given) => {
		if (ac) {
			if (ac.state === 'suspended' && loud > 0) ac.resume();
			return;
		}
		ac = given ?? new AudioContext({ latencyHint: 0.05 });
		out = ac.createGain();
		out.gain.value = 0;
		const lim = ac.createDynamicsCompressor();
		lim.threshold.value = -10;
		lim.knee.value = 8;
		lim.ratio.value = 12;
		lim.attack.value = 0.004;
		lim.release.value = 0.3;
		meter = ac.createAnalyser();
		meter.fftSize = 8192;
		out.connect(lim).connect(meter).connect(ac.destination);
		bed = ac.createGain();
		bed.gain.value = 0.1;
		const low = ac.createBiquadFilter();
		low.type = 'lowpass';
		low.frequency.value = 260;
		heart = low.frequency;
		low.connect(bed).connect(out);
		for (const [f, g, r] of [
			[55, 0.32, 0.05],
			[55.3, 0.32, 0.07],
			[82.4, 0.28, 0.043],
			[110.4, 0.16, 0.09],
			[164.9, 0.07, 0.061]
		]) {
			const o = ac.createOscillator(),
				a = ac.createGain(),
				l = ac.createOscillator(),
				lg = ac.createGain();
			o.type = f < 100 ? 'sine' : 'triangle';
			o.frequency.value = f;
			a.gain.value = g;
			l.frequency.value = r;
			lg.gain.value = g * 0.6;
			l.connect(lg).connect(a.gain);
			o.connect(a).connect(low);
			o.start();
			l.start();
		}
		const nb = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate),
			nd = nb.getChannelData(0);
		for (let i = 0, y = 0; i < nd.length; i++) {
			y += (Math.random() * 2 - 1 - y) * 0.25;
			nd[i] = y;
		}
		const N = ac.createBufferSource();
		N.buffer = nb;
		N.loop = true;
		band = ac.createBiquadFilter();
		band.type = 'bandpass';
		band.Q.value = 0.8;
		band.frequency.value = 180;
		wind = ac.createGain();
		wind.gain.value = 0;
		N.connect(band).connect(wind).connect(out);
		N.start();
		glide(out.gain, full(), 1.4);
		bank = await prepare();
	};
	const LEVEL = 0.8,
		live = (at) => ac && bank && (at !== undefined || ac.state === 'running');
	/** Plays string i of the bank. It is planned a little ahead, so a late picture never cuts into its beginning. */
	const pluck = (i, g, pan, at) => {
		const now = ac.currentTime,
			t = at ?? now + 0.04;
		if (at === undefined) {
			voices = voices.filter((v) => v.end > now);
			if (voices.length > 11) {
				const v = voices.shift();
				v.e.gain.setTargetAtTime(0, now + 0.02, 0.08);
			}
		}
		const s = ac.createBufferSource(),
			e = ac.createGain(),
			p = ac.createStereoPanner();
		s.buffer = bank;
		e.gain.value = g;
		p.pan.value = pan;
		s.connect(e).connect(p).connect(out);
		s.start(t, i * LONG, LONG - 0.05);
		voices.push({ e, end: t + LONG });
	};
	return {
		start,
		peak() {
			if (!ac) return null;
			const d = new Float32Array(8192);
			meter.getFloatTimeDomainData(d);
			return [
				ac.state,
				Math.max(...d.map(Math.abs)).toFixed(3),
				Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length).toFixed(3)
			];
		},
		get on() {
			return on;
		},
		toggle() {
			on = !on;
			if (ac) glide(out.gain, full(), 0.15);
			return on;
		},
		prepare /** How loud the page wants it, 0..1; at 0 it sleeps after fading. */,
		level(v) {
			if (v === loud) return;
			loud = v;
			clearTimeout(nap);
			if (!ac) return;
			if (v > 0 && ac.state === 'suspended') ac.resume();
			glide(out.gain, full(), 0.3);
			if (!v) nap = setTimeout(() => ac.suspend(), 1500);
		},
		close() {
			clearTimeout(nap);
			ac?.close();
		},
		/** height: where on the hill the foot falls; higher ground, higher string. */
		step(side, speed, height, at) {
			if (!live(at)) return;
			const i = Math.max(0, Math.min(7, Math.round(2.5 + height * 1.8 + ((k++ * 5) % 3) - 1)));
			pluck(i + (speed > 2.6 ? 8 : 0), 0.055 + 0.018 * Math.min(speed, 4), side * 0.25, at);
		},
		answer(at) {
			if (!live(at)) return;
			const t = at ?? ac.currentTime + 0.04;
			CHORD.forEach((s, i) => pluck(16 + i, 0.06, (i - 1.5) * 0.3, t + 0.26 * i));
			glide(heart, 420, 1.2, t);
			heart.setTargetAtTime(260, t + 3, 2.2);
		},
		calm(c) {
			if (ac && Math.abs(c - was) > 0.03) {
				was = c;
				still = c;
				glide(bed.gain, 0.1 + 0.05 * c, 1);
			}
		},
		/** The wave comes: near 0..1, speed 0..1, light 1..0 (at 0 there is nothing left to hear). */
		wave(near, speed, light) {
			if (!ac || !wind) return;
			const w = near + 2 * speed + 4 * (1 - light);
			if (Math.abs(w - w0) < 0.04) return;
			w0 = w;
			glide(wind.gain, (0.1 * near + 0.34 * speed) * light, 0.35);
			glide(band.frequency, 180 + 260 * near + 900 * speed, 0.4);
			glide(heart, 260 + 160 * near, 0.6);
			glide(bed.gain, (0.1 + 0.05 * still + 0.09 * near) * light, 0.4);
		}
	};
}
