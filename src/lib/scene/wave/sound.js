// @ts-nocheck
// sound.js : one sound. A low breath of the place, a wind that passes through the threads and leaves silence behind, and a plucked string under every step. All made here, no files.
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
/** A slow curve that never jumps and closes on itself; it steers the wind on the sound's own clock. */
const R = 3000,
	GUST = 72,
	breathe = () => new Promise((f) => setTimeout(f));
function curve(sec, every, shape, knot = Math.random) {
	const m = Math.round(sec / every),
		k = Array.from({ length: m }, (_, i) => knot(i)),
		d = new Float32Array(Math.round(sec * R));
	for (let i = 0; i < d.length; i++) {
		const u = i / d.length,
			x = ((u + 0.021 * Math.sin(12.566 * u) + 0.011 * Math.sin(31.416 * u) + 1) % 1) * m,
			j = x | 0,
			f = x - j,
			e = f * f * (3 - 2 * f);
		d[i] = shape(k[j] + (k[(j + 1) % m] - k[j]) * e);
	}
	return d;
}
/** The air itself, made once. Plain noise is uneven from moment to moment, and low down the ear takes that for torn paper: so each band of it is evened out by its own loudness. Nothing under 300 Hz, nothing sharp above. */
async function air() {
	const n = RATE * 9,
		x = RATE,
		all = [],
		pass = (d, hz, high, back) => {
			const a = Math.exp((-2 * Math.PI * hz) / RATE);
			let y = 0;
			for (let k = 0; k < d.length; k++) {
				const i = back ? d.length - 1 - k : k;
				y = d[i] + (y - d[i]) * a;
				d[i] = high ? d[i] - y : y;
			}
			return d;
		};
	for (let c = 0; c < 2; c++) {
		const sum = new Float32Array(n + x),
			out = new Float32Array(n);
		for (const [lo, hi, g] of [
			[320, 460, 1],
			[460, 680, 0.8],
			[680, 1050, 0.5]
		]) {
			const d = Float32Array.from({ length: n + x }, () => Math.random() * 2 - 1);
			for (let k = 0; k < 3; k++) {
				pass(d, lo, true);
				pass(d, hi, false);
			}
			const e = d.map((v) => v * v);
			pass(e, 45, false);
			pass(e, 45, false, true);
			for (let i = 0; i < d.length; i++) sum[i] += (g * d[i]) / Math.sqrt(e[i] + 1e-9);
			await breathe();
		}
		for (let k = 0; k < 2; k++) {
			const e = sum.map((v) => v * v);
			pass(e, 130, false);
			pass(e, 130, false, true);
			for (let i = 0; i < sum.length; i++) sum[i] *= 1.6 / Math.sqrt(e[i] + 1e-9);
			pass(sum, 1300, false);
		}
		for (let i = 0; i < n; i++)
			out[i] = i < x ? sum[i] * Math.sqrt(i / x) + sum[n + i] * Math.sqrt(1 - i / x) : sum[i];
		all.push(out);
		await breathe();
	}
	const gust = curve(
			GUST,
			4.5,
			(v) => v,
			(i) => (i % 2 ? 0.55 + 0.45 * Math.random() : 0.12 + 0.3 * Math.random())
		),
		shivers = [];
	for (let i = 0; i < 6; i++) {
		await breathe();
		shivers.push(curve(9 + 1.7 * i, 0.7, (v) => (v - 0.5) * 22));
	}
	return {
		all,
		shivers,
		loud: gust.map((v) => Math.pow(Math.max(0, (v - 0.3) / 0.7), 1.3)),
		rise: gust.map((v) => (v - 0.55) * 900)
	};
}
const AIR = 0.02,
	SING = 0.009;
/** Wind over threads. A thread sings higher the faster the air passes and holds no note; that is why it is wind and not a chord. Gusts go from left to right, and between them there is nothing. */
function createWind(ac, to, breath) {
	const lift = ac.createConstantSource(),
		hang = (d) => {
			const b = ac.createBuffer(1, d.length, R);
			b.copyToChannel(d, 0);
			return b;
		},
		loud = hang(breath.loud),
		rise = hang(breath.rise),
		shivers = breath.shivers.map(hang);
	const play = (b, param, k = 1, at = 0) => {
		const n = ac.createBufferSource(),
			g = ac.createGain();
		n.buffer = b;
		n.loop = true;
		g.gain.value = k;
		n.connect(g).connect(param);
		n.start(0, at % b.duration);
	};
	lift.offset.value = 0;
	lift.start();
	const steady = ac.createConstantSource();
	steady.offset.value = 0;
	steady.start();
	const hold = (param, k) => {
		const g = ac.createGain();
		g.gain.value = k;
		steady.connect(g).connect(param);
	};
	[1, 1.31, 1.77, 2.29, 3.05].forEach((m, i) => {
		const amp = ac.createGain(),
			pan = ac.createStereoPanner(),
			at = GUST - i * 0.8;
		amp.gain.value = 0;
		play(loud, amp.gain, SING / (1 + 0.4 * i), at);
		hold(amp.gain, SING / (1 + 0.4 * i));
		pan.pan.value = -0.7 + 0.35 * i;
		amp.connect(pan).connect(to);
		for (let j = 0; j < 6; j++) {
			const o = ac.createOscillator();
			o.frequency.value = 168 * m + (j - 2.5) * 1.9 + Math.random() - 0.5;
			/* a few beats a second: a shimmer, not a rattle */ lift.connect(o.detune);
			play(rise, o.detune, 1, at);
			play(shivers[j], o.detune, 1, i * 3.1 + j);
			o.connect(amp);
			o.start();
		}
	});
	const b = ac.createBuffer(2, breath.all[0].length, RATE);
	breath.all.forEach((d, c) => b.copyToChannel(d, c));
	const air = ac.createBufferSource(),
		open = ac.createBiquadFilter(),
		amp = ac.createGain();
	air.buffer = b;
	air.loop = true;
	open.type = 'lowpass';
	open.frequency.value = 620;
	open.Q.value = 0.4;
	amp.gain.value = 0;
	play(loud, amp.gain, AIR, GUST - 1.6);
	hold(amp.gain, AIR);
	play(rise, open.detune, 1.8, GUST - 1.6);
	lift.connect(open.detune);
	air.connect(open).connect(amp).connect(to);
	air.start();
	return { lift: lift.offset, steady: steady.offset };
}
let made = null; // the strings and the air, once for the whole page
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
		lift = null,
		w0 = -1,
		still = 0,
		near = 0,
		rushing = 0,
		lit = 1,
		big = 0,
		voices = [],
		loud = 1,
		nap = 0,
		parts = null;
	/** The strings may be made long before the first sound is allowed. */
	const prepare = () => (made ??= Promise.all([strings(), air()])),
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
		/* Always two channels: when the first left-right sound joined the one-channel hum, the filters behind began anew in the middle of the wave, and that was heard as a pop. */ out.channelCount = 2;
		out.channelCountMode = 'explicit';
		const lim = ac.createDynamicsCompressor();
		lim.threshold.value = -10;
		lim.knee.value = 8;
		lim.ratio.value = 12;
		lim.attack.value = 0.004;
		lim.release.value = 0.3;
		meter = ac.createAnalyser();
		meter.fftSize = 8192;
		const soft = ac.createBiquadFilter();
		soft.type = 'highshelf';
		soft.frequency.value = 700;
		soft.gain.value = -6;
		out.connect(soft).connect(lim).connect(meter).connect(ac.destination);
		parts = {};
		for (const n of ['low', 'strings', 'wind']) (parts[n] = ac.createGain()).connect(out);
		bed = ac.createGain();
		bed.gain.value = 0;
		const low = ac.createBiquadFilter();
		low.type = 'lowpass';
		low.frequency.value = HUM;
		heart = low.frequency;
		low.connect(bed).connect(parts.low);
		// One deep tone, quiet and alone; what swells is an octave higher. (Two deep tones close together, 55 and 55.3 Hz, piled up every two seconds and headphones crackled on it.)
		for (const [f, g, r, much, type] of [
			[55, 0.15, 0, 0, 'sine'],
			[82.5, 0.28, 0.043, 0.5, 'sine'],
			[110, 0.23, 0.05, 0.3, 'sine'],
			[110.3, 0.2, 0.07, 0.3, 'sine'],
			[165, 0.09, 0.061, 0.5, 'triangle']
		]) {
			const o = ac.createOscillator(),
				a = ac.createGain();
			o.type = type;
			o.frequency.value = f;
			a.gain.value = g;
			if (r) {
				const l = ac.createOscillator(),
					lg = ac.createGain();
				l.frequency.value = r;
				lg.gain.value = g * much;
				l.connect(lg).connect(a.gain);
				l.start();
			}
			o.connect(a).connect(low);
			o.start();
		}
		wind = ac.createGain();
		wind.gain.value = 0;
		wind.connect(parts.wind);
		blend(true);
		glide(out.gain, full(), 1.4);
		const [plucked, breath] = await prepare();
		if (ac.state === 'closed') return;
		lift = createWind(ac, wind, breath);
		blend(true);
		bank = plucked;
	};
	/** The one place where the parts are weighed against each other. Standing still, the wind dies down and the place is almost silent: that is what makes it large. */
	function blend(now) {
		if (!ac || !wind) return;
		const w = near + 2 * rushing + 4 * (1 - lit) + 0.7 * still + 9 * big;
		if (!now && Math.abs(w - w0) < 0.04) return;
		w0 = w;
		glide(bed.gain, (0.085 + 0.02 * still + 0.05 * near + 0.02 * big) * lit, 0.8);
		glide(
			wind.gain,
			!lift ? 0 : (0.24 * (1 - 0.55 * still) + 0.35 * near + 0.45 * rushing) * lit,
			0.8
		);
		glide(heart, HUM + 140 * near, 0.6);
		if (lift) {
			glide(lift.lift, 420 * rushing + 150 * near - 520 * big, 1.6);
			glide(lift.steady, 0.45 * rushing, 1.2);
		}
	}
	const LEVEL = 0.6,
		HUM = 340,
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
		s.connect(e).connect(p).connect(parts.strings);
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
		/** Only some of the parts (for listening tests): names of 'low', 'strings', 'wind'. */
		only(names) {
			for (const n in parts ?? {}) glide(parts[n].gain, names.includes(n) ? 1 : 0, 0.1);
		},
		get context() {
			return ac;
		},
		get bus() {
			return out;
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
			glide(heart, 520, 1.2, t);
			heart.setTargetAtTime(HUM + 140 * near, t + 3, 2.2);
		},
		calm(c) {
			if (Math.abs(c - was) > 0.03) {
				was = still = c;
				blend();
			}
		},
		/** The mountain-high place sounds deeper and slower. */ place(b) {
			big = b;
			blend();
		},
		/** The wave comes: near 0..1, speed 0..1, light 1..0 (at 0 there is nothing left to hear). */
		wave(close, speed, light) {
			near = close;
			rushing = speed;
			lit = light;
			blend();
		}
	};
}
