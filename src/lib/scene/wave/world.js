// @ts-nocheck
// world.js : walking inside the wave, as one piece that any page can hold. The light is light.js, the ground ground.js, the figure the same as everywhere (its files are untouched).
import * as THREE from 'three';
import { noiseTexture, U } from './noise.js';
import { createWanderer, SPEED } from './wanderer/figure.js';
import { card, createLight, SL, K } from './light.js';
import { dunes, shape, under } from './ground.js';
import { createComing } from './coming.js';
import { createFeet } from './feet.js';
import { createSound } from './sound.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils,
	FOV = 1.02;
/**
 * canvas: where the light goes. calm: reduced motion. low: the saving card. cap / scale: at most so many points, so much of the picture size.
 * fixed: the page asks for this quality and no other. record: keep a list of the sounds (for films). Returns null when this machine cannot do it.
 * @param {HTMLCanvasElement} canvas
 * @param {{ calm?: boolean, low?: boolean, cap?: number, scale?: number, share?: number, fixed?: boolean, record?: boolean, expo?: number, slim?: boolean, oninfo?: ((text: string) => void) | null, onlost?: (() => void) | null }} options
 */
export async function createWave(
	canvas,
	{
		calm = false,
		low = false,
		cap = 8e6,
		scale = 1,
		share = 1,
		fixed = false,
		record = false,
		expo = 0.85,
		slim = true,
		oninfo = null,
		onlost = null
	} = {}
) {
	const dev = await card(low);
	if (!dev) return null;
	let gone = false,
		calmUser = calm;
	dev.lost.then(() => {
		if (!gone) onlost?.();
	});
	const sound = createSound(),
		log = [];

	// The figure is drawn alone, see-through, only as large as it is on screen, and handed to the light.
	const FS = 1024,
		fc = document.createElement('canvas'),
		gl = new THREE.WebGLRenderer({
			canvas: fc,
			alpha: true,
			antialias: true,
			premultipliedAlpha: true,
			preserveDrawingBuffer: true,
			powerPreference: 'high-performance'
		});
	gl.setPixelRatio(1);
	gl.setSize(FS, FS, false);
	gl.setClearColor(0, 0);
	gl.outputColorSpace = THREE.LinearSRGBColorSpace;
	gl.toneMapping = THREE.NoToneMapping;
	gl.autoClear = false;
	gl.setScissorTest(true);
	U.uNoise.value = noiseTexture();
	const figure = await createWanderer({ noise: U.uNoise.value, time: U.uTime }),
		scene = new THREE.Scene();
	scene.add(figure.group);
	figure.halo = false;
	const feet = createFeet(figure);
	// Shoulders were only as wide as the hair: a little more shoulder, a little less head.
	if (slim) {
		for (const k of ['l', 'r']) figure.bones[`upperarm_${k}`].position.multiplyScalar(1.1);
		figure.bones.Head.scale.setScalar(1.03);
	}

	const S = {
		t: 0,
		flow: 0,
		frame: 0,
		x: 0,
		z: 0,
		y: 0,
		sx: 0,
		sz: 0,
		heading: Math.PI,
		speed: 0,
		base: -2.6,
		still: 0,
		far: 0,
		calm: 0,
		heart: 0,
		pulse: 0,
		heartGo: 0,
		lz: 34,
		simT: 0,
		yaw: 0.16,
		pitch: 0.12,
		zoom: 1,
		arrive: 0,
		nx: 0,
		nz: 0,
		slip: 0,
		F: 1,
		tx: 0,
		tz: 0,
		ty: 0,
		moved: false
	};
	const coming = createComing(S, () => calmUser);
	const keys = new Set(),
		hits = [],
		rings = Array.from({ length: 16 }, () => [0, 0, -99, 0]);
	let nr = 0;
	const ringAt = (x, z, w) => {
		rings[nr++ % 16] = [x, z, S.t, w];
	};
	const cam = {
		p: new THREE.Vector3(),
		r: new THREE.Vector3(),
		u: new THREE.Vector3(),
		f: new THREE.Vector3(),
		old: null
	};
	S.y = S.ty = dunes(0, 0, 0);
	let light = null,
		count = 0,
		hold = null,
		W = 0,
		H = 0;
	const small = /intel|arm|qualcomm|img|imagination/i.test(dev.name) && !fixed,
		full = scale,
		quality = { cap, share: small ? share * 0.35 : share, scale: small ? scale * 0.7 : scale },
		view = { w: 0, h: 0 };
	const recount = () =>
		(count = Math.max(2048, Math.min(SL, Math.round(light.maxS * 0.7 * quality.share))) & ~255);
	function size() {
		light?.destroy();
		const dpr = Math.min(devicePixelRatio, 2),
			k = Math.min(1, 1920 / (view.w * dpr)) * dpr * quality.scale;
		W = Math.max(240, (view.w * k) | 0);
		H = Math.max(240, (view.h * k) | 0);
		S.F = Math.min(H * FOV, W * 1.6);
		light = createLight(dev, canvas, W, H, quality.cap);
		cam.old = null;
		recount();
	}

	const v = new THREE.Vector3(),
		eye = new THREE.PerspectiveCamera(50, 1, 0.05, 400),
		stand = new THREE.Matrix4(),
		tip = new THREE.Quaternion(),
		nrm = new THREE.Vector3();
	eye.matrixAutoUpdate = false;
	eye.matrixWorldAutoUpdate = false;
	// The programs are made beside the page, not in its way.
	gl.debug.checkShaderErrors = false;
	await gl.compileAsync(scene, eye);
	function tick(dt) {
		S.t += dt;
		U.uTime.value = S.t;
		let fx = 0,
			fz = 0;
		if (coming.held) keys.clear();
		if (keys.has('KeyW') || keys.has('ArrowUp') || hold?.walk) fz -= 1;
		if (keys.has('KeyS') || keys.has('ArrowDown')) fz += 1;
		if (keys.has('KeyA') || keys.has('ArrowLeft')) fx -= 1;
		if (keys.has('KeyD') || keys.has('ArrowRight')) fx += 1;
		if ((fx || fz) && figure.state.sitting) figure.sit(false);
		if (figure.seated > 0.12) fx = fz = 0;
		const going = !!(fx || fz),
			run = keys.has('ShiftLeft') || keys.has('ShiftRight');
		// The hill is felt: slower up, a little quicker down.
		const climb = S.sx * Math.sin(S.heading) + S.sz * Math.cos(S.heading),
			hill = clamp(1 - climb * (climb > 0 ? 0.95 : 0.45), 0.55, 1.18),
			goal = going ? (run ? SPEED.run : SPEED.walk) * hill : 0;
		S.speed += (goal - S.speed) * (1 - Math.exp(-dt * (going ? 3.2 : 5)));
		if (going) {
			const want = Math.atan2(fx, fz) + S.yaw,
				d = Math.atan2(Math.sin(want - S.heading), Math.cos(want - S.heading));
			S.heading += d * (1 - Math.exp(-dt * 6));
		}
		S.x += Math.sin(S.heading) * S.speed * dt;
		S.z += Math.cos(S.heading) * S.speed * dt;
		// The wave draws back before you and never quite lets you go: no edge, and no arriving either.
		const foot = shape.big ? 9 : 2.6;
		S.base +=
			(clamp(S.base, S.x - (shape.big ? 52 : 15), S.x - foot) - S.base) * (1 - Math.exp(-dt * 4));
		S.base = Math.min(S.base, S.x - foot + 0.7);
		// Sit and wait: then the place changes around you (coming.js). Figure and eye stay exactly where they are.
		if (coming.step(dt, figure.seated)) {
			place(1 - shape.big);
			S.ty += dunes(S.x, S.z, S.t) - S.y;
			S.lift = 0;
			S.slip = 1;
			cam.old = null;
			rings.forEach((r) => (r[2] = -99));
			sound.answer();
		}
		sound.wave(
			Math.min(1, coming.wrap) * (coming.wrap > 1 ? 2 - coming.wrap : 1),
			coming.hurry,
			coming.light
		);
		S.lz += ((shape.big ? 105 : 34) - S.speed * 2.2 - S.lz) * (1 - Math.exp(-dt * 0.5));
		const e = 0.3,
			y = dunes(S.x, S.z, S.t);
		S.y = y;
		S.sx = (dunes(S.x + e, S.z, S.t) - dunes(S.x - e, S.z, S.t)) / (2 * e);
		S.sz = (dunes(S.x, S.z + e, S.t) - dunes(S.x, S.z - e, S.t)) / (2 * e);
		const step = figure.update(dt, {
			x: S.x,
			z: S.z,
			heading: S.heading,
			speed: S.speed,
			windX: calmUser ? 0.3 : 0.8,
			windZ: calmUser ? -0.2 : -0.7,
			eye: v.copy(cam.p).setY(cam.p.y - y)
		});
		S.nx += (S.sx - S.nx) * (1 - Math.exp(-dt * 2));
		S.nz += (S.sz - S.nz) * (1 - Math.exp(-dt * 2));
		figure.facing = S.heading;
		S.drop = feet(
			dt,
			(a, b) => dunes(a, b, S.t),
			y,
			(1 - smoothstep(figure.seated, 0, 0.6)) * (1 - smoothstep(figure.state.y, 0.02, 0.2))
		);
		if (step) {
			const f = figure.bones[step > 0 ? 'ball_l' : 'ball_r'].getWorldPosition(v),
				k = clamp(S.speed / SPEED.run, 0.3, 1);
			hits.push([f.x, f.z, 0.05 + 0.03 * k, 0.34]);
			ringAt(f.x, f.z, 0.12 * k);
			sound.step(step, S.speed, y);
			if (record) log.push([S.t, 'step', step, S.speed, y]);
		}
		if (figure.state.landed) {
			figure.state.landed = false;
			hits.push([S.x, S.z, 0.3, 0.6]);
			ringAt(S.x, S.z, 0.6);
			S.heartGo = 1.4;
			sound.answer();
			if (record) log.push([S.t, 'answer']);
		}
		// Stopping: one wide ring goes out, reaches the wave, and the wave answers.
		if (going) {
			S.moved = true;
			S.still = 0;
		} else {
			S.still += dt;
			if (S.moved && S.speed < 0.25) {
				S.moved = false;
				hits.push([S.x, S.z, 0.16, 0.9]);
				ringAt(S.x, S.z, 0.9);
				S.heartGo = 1.6;
			}
		}
		if (S.heartGo > 0 && (S.heartGo -= dt) <= 0) {
			S.pulse = 1;
			if (S.still > 0.5) {
				sound.answer();
				if (record) log.push([S.t, 'answer']);
			}
		}
		S.pulse *= Math.exp(-dt * 0.6);
		S.heart += (S.pulse * 1.5 - S.heart) * (1 - Math.exp(-dt * 1.7)); // a breath, not a flash
		const c = smoothstep(S.still, 1.5, 9);
		S.calm += (c - S.calm) * (1 - Math.exp(-dt * (c > S.calm ? 0.8 : 1.6)));
		sound.calm(S.calm);
		S.flow += dt * (1 - 0.72 * S.calm);
		// After a while the eye leaves you behind.
		const away = figure.seated > 0.3 || coming.now > 0 ? 0 : smoothstep(S.still, 6, 30);
		S.far += (away - S.far) * (1 - Math.exp(-dt * (away > S.far ? 1.5 : 1.3)));
		S.tx += (S.x - S.tx) * (1 - Math.exp(-dt * 6));
		S.tz += (S.z - S.tz) * (1 - Math.exp(-dt * 6));
		S.ty += (y + figure.state.y * 0.5 - S.ty) * (1 - Math.exp(-dt * 4));
		S.arrive = Math.max(0, S.arrive - dt / 3.4);
		aim();
		S.slip = Math.max(0, S.slip - dt / 6);
	}
	/** Which place: 0 the wave, 1 the same wave as high as a mountain. */
	function place(big) {
		shape.big = big;
		sound.place(big);
		S.base = S.x - (big ? 30 : 9);
		S.lz = big ? 105 : 34;
	}
	const rel = new THREE.Vector3(),
		slip = new THREE.Vector3();
	function aim() {
		const f = S.far * S.far * (3 - 2 * S.far),
			ct = coming.near,
			back = shape.big ? 15 : 6.2,
			dist = lerp(lerp(back * S.zoom, 4.9, ct) * (1 + 0.05 * S.speed), shape.big ? 48 : 33, f),
			yaw = S.yaw + f * 0.1,
			pitch = lerp(lerp(S.pitch, 0.1, ct), 0.085, f),
			seat = figure.seated * 0.5 * (1 - f);
		const p = cam.p.set(
			S.tx + Math.sin(yaw) * Math.cos(pitch) * dist,
			S.ty + 1.25 - seat + Math.sin(pitch) * dist,
			S.tz + Math.cos(yaw) * Math.cos(pitch) * dist
		);
		p.x = Math.max(p.x, S.base - (shape.big ? 20 : 7));
		const fall = S.arrive * S.arrive * (3 - 2 * S.arrive);
		p.y += 9 * fall;
		p.z += 5 * fall;
		p.y =
			Math.max(p.y, under(p.x, p.z, S.t, S.base, S.z) + 0.45 + 0.9 * f, S.ty + 0.35) +
			0.015 * Math.sin(S.t * 0.7);
		// No hill may stand between the eye and the figure: the eye rises over it.
		const yt = S.ty + 0.06,
			room = 0.12 + 0.25 * f;
		let up = p.y;
		for (let i = 1; i <= 24; i++) {
			const u = i / 24,
				x = lerp(S.tx, p.x, u),
				z = lerp(S.tz, p.z, u);
			up = Math.max(up, yt + (under(x, z, S.t, S.base, S.z) + room * Math.min(1, u * 5) - yt) / u);
		}
		S.lift = lerp(S.lift ?? 0, up - p.y, 0.06);
		p.y += S.lift;
		// The place has just changed: the eye goes on from where it was.
		const at = v.set(S.tx, S.ty, S.tz);
		if (S.slip === 1) slip.copy(rel).add(at).sub(p);
		if (S.slip > 0) p.addScaledVector(slip, S.slip * S.slip * (3 - 2 * S.slip));
		else rel.copy(p).sub(at);
		// Look past the figure: it stands low in the picture and the wave has the room above.
		const L = v
				.set(S.tx, S.ty + 1.35 - seat, S.tz)
				.sub(p)
				.normalize(),
			tilt =
				lerp(0.155 + 0.13 * shape.big * (1 - coming.near), 0.17 + 0.05 * shape.big, f) *
				clamp(S.zoom, 0.3, 1),
			h = Math.atan2(L.x, L.z) + lerp(0.13, 0.0, f) * clamp(S.zoom, 0.3, 1),
			q = Math.asin(clamp(L.y, -1, 1)) + tilt;
		cam.f.set(Math.sin(h) * Math.cos(q), Math.sin(q), Math.cos(h) * Math.cos(q));
		cam.r.crossVectors(cam.f, v.set(0, 1, 0)).normalize();
		cam.u.crossVectors(cam.r, cam.f);
	}
	const data = new Float32Array(136),
		own = {
			f: new THREE.Vector3(),
			r: new THREE.Vector3(),
			u: new THREE.Vector3(),
			p: new THREE.Vector3()
		};
	function drawFigure(F) {
		// Around the figure: a square on the screen, a little larger than it.
		const mid = v.set(S.x, S.y + 0.92 + figure.state.y, S.z).sub(cam.p),
			z = mid.dot(cam.f);
		if (z < 0.4) return null;
		const far = mid.length(),
			G = (F * far) / z,
			s = (2.9 * F) / Math.max(z - 0.3, 0.4),
			n = Math.min(FS, Math.ceil(clamp(s * 2, 64, FS)));
		// A wide lens stretches whatever stands low in the picture (the legs by a tenth). So the figure is looked at straight, and set down where its feet are.
		const f = own.f.copy(mid).normalize(),
			R = own.r.crossVectors(f, cam.u).normalize(),
			u = own.u.crossVectors(R, f),
			low = own.p.set(S.x, S.y + S.drop, S.z).sub(cam.p),
			lz = low.dot(cam.f),
			oz = low.dot(f);
		if (lz < 0.2 || oz < 0.2) return null;
		const px = W / 2 + (F * low.dot(cam.r)) / lz - (G * low.dot(R)) / oz,
			py = H / 2 - (F * low.dot(cam.u)) / lz + (G * low.dot(u)) / oz,
			x0 = px - s / 2,
			y0 = py - s / 2;
		if (px + s < 0 || px - s > W || py + s < 0 || py - s > H) return null;
		const a = 0.05,
			b = 400,
			e = (a * s) / 2 / G;
		eye.projectionMatrix.makePerspective(-e, e, e, -e, a, b);
		eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
		// The figure lives on a flat world of its own; it is only lifted to the hill (feet.js bends the legs). Sitting, it tips a little with the ground, as a whole.
		nrm.set(-S.nx, 1, -S.nz).normalize();
		tip.identity().slerp(tip.clone().setFromUnitVectors(v.set(0, 1, 0), nrm), 0.6 * figure.seated);
		stand.makeRotationFromQuaternion(tip);
		const o = v.set(S.x, 0, S.z).applyMatrix4(stand);
		stand.setPosition(S.x - o.x, S.y + S.drop - o.y, S.z - o.z);
		// our right-handed eye: x right = -r of three (it looks down -z)
		eye.matrixWorld.set(
			R.x,
			u.x,
			-f.x,
			cam.p.x,
			R.y,
			u.y,
			-f.y,
			cam.p.y,
			R.z,
			u.z,
			-f.z,
			cam.p.z,
			0,
			0,
			0,
			1
		);
		eye.matrixWorldInverse
			.set(
				R.x,
				R.y,
				R.z,
				-R.dot(cam.p),
				u.x,
				u.y,
				u.z,
				-u.dot(cam.p),
				-f.x,
				-f.y,
				-f.z,
				f.dot(cam.p),
				0,
				0,
				0,
				1
			)
			.multiply(stand);
		gl.setViewport(0, FS - n, n, n);
		gl.setScissor(0, FS - n, n, n);
		gl.clear();
		gl.render(scene, eye);
		return { rect: [x0, y0, s, s], z, n };
	}
	function paint(dt, part = 1) {
		const F = S.F,
			L = [S.base + 0.1 * (S.x - S.base), (shape.big ? 24 : 6) + 1.5 * S.heart, S.z - S.lz];
		figure.light({
			key: [L[0] - S.x, 5, L[2] - S.z],
			keyCol: [0.32, 0.33, 0.35],
			fill: [0.012, 0.012, 0.015],
			rim: [1.3, 1.32, 1.4]
		});
		const o = drawFigure(F);
		S.simT += dt;
		const steps = S.simT >= 1 / 60;
		if (steps) S.simT = Math.min(S.simT - 1 / 60, 1 / 60);
		const c = cam.old ?? { p: cam.p.clone(), r: cam.r.clone(), u: cam.u.clone(), f: cam.f.clone() },
			d = data;
		S.frame++;
		const put = (i, a, w) => {
			d[i] = a.x;
			d[i + 1] = a.y;
			d[i + 2] = a.z;
			d[i + 3] = w;
		};
		d[0] = S.t;
		d[1] = S.flow;
		d[2] = S.frame % 1024;
		const many = Math.max(2048, count * part * (1 - 0.15 * coming.hurry)) & ~255;
		d[3] = many;
		put(4, cam.p, F);
		put(8, cam.r, S.calm);
		put(12, cam.u, S.heart);
		put(16, cam.f, S.base);
		d.set([...L, 1 + 0.35 * S.heart, S.x, S.y, S.z, figure.seated], 20);
		put(28, c.p, cam.old ? 1 - (1 - (S.keep ?? 0.86)) * Math.min(1.5, dt * 60) : 0);
		put(32, c.r, shape.big);
		put(36, c.u, coming.reach);
		put(40, c.f, Math.max(0.3, cam.p.y - S.y));
		d.set(o ? o.rect : [-9, -9, 1, 1], 44);
		d.set([o?.z ?? 0, expo, o?.n ?? 1, 1], 48);
		d.set([coming.wrap, coming.hurry, coming.rush, coming.white], 68);
		for (let i = 0; i < 4; i++) {
			const h = steps ? hits.shift() : null;
			d.set(h ?? [0, 0, 0, 1], 52 + i * 4);
		}
		rings.forEach((r, i) => d.set(r, 72 + i * 4));
		light.frame(d, many, steps, o ? fc : null);
		cam.old = { p: cam.p.clone(), r: cam.r.clone(), u: cam.u.clone(), f: cam.f.clone() };
	}

	// What the page tells us. Keys by their code; the pointer: hold to walk, drag to look.
	const press = (code) => {
			sound.start();
			if (code === 'Space') {
				figure.jump();
				S.still = 0;
			} else if (code === 'KeyC') {
				if (S.speed < 2.2) figure.sit();
			} else keys.add(code);
		},
		release = (code) => (code ? keys.delete(code) : keys.clear());
	const pointer = {
		down(x, y) {
			sound.start();
			hold = { x, y, moved: false, walk: false };
			hold.timer = setTimeout(() => hold && !hold.moved && (hold.walk = true), 220);
		},
		move(x, y) {
			if (!hold) return;
			const dx = x - hold.x,
				dy = y - hold.y;
			if (!hold.moved && Math.hypot(dx, dy) < 5) return;
			hold.moved = true;
			S.yaw -= dx * 0.0042;
			S.pitch = clamp(S.pitch + dy * 0.003, -0.35, 1.1);
			hold.x = x;
			hold.y = y;
		},
		up() {
			clearTimeout(hold?.timer);
			hold = null;
		}
	};
	const zoom = (d) => {
		S.zoom = clamp(S.zoom * Math.exp(d * 0.001), 0.3, 3);
	};

	let last = 0,
		n = 0,
		slow = 0,
		quick = 0,
		t0 = 0,
		since = 0,
		best = 1e9,
		asked = 0,
		rs = 0,
		trial = null,
		patience = 5,
		steps = 4;
	/** The page's size in its own pixels. The first one counts at once, later ones when the pulling stops. */
	function resize(w, h) {
		if (w === view.w && h === view.h) return;
		const first = !light;
		view.w = w;
		view.h = h;
		clearTimeout(rs);
		if (first) {
			size();
			aim();
		} else rs = setTimeout(() => !gone && size(), 200);
	}
	/**
	 * Does the machine keep up? A laptop card saves power and wakes slowly: for some seconds it looks weak although it is not, and less work only lets it sleep deeper.
	 * So nothing is taken away at the first stumble, and what was taken away without making it faster is given back.
	 */
	function judge(f, cost) {
		const set = (sc, sh) => {
			const re = Math.abs(sc - quality.scale) > 0.01;
			quality.scale = sc;
			quality.share = sh;
			if (re) size();
			else recount();
		};
		if (coming.now > 0) return; // never while the place changes
		if (trial && --trial.wait <= 0) {
			const t = trial;
			trial = null;
			slow = quick = 0;
			if (t.up) {
				if (f < 45 && cost > 17) {
					set(t.scale, t.share);
					steps = 0;
				}
			} else if (cost > 0.72 * t.cost && f < 45) {
				set(t.scale, t.share);
				patience = Math.min(60, patience * 3);
			}
			return;
		}
		if (trial) return;
		slow = f < 42 && cost > 20 ? slow + 1 : 0;
		quick = f > 55 && cost < 9 ? quick + 1 : 0;
		const old = { scale: quality.scale, share: quality.share, cost, wait: 4 };
		if (slow >= patience) {
			slow = 0;
			if (f < 20) set(Math.max(0.5, quality.scale * 0.7), Math.max(0.1, quality.share * 0.5));
			else if (quality.share > 0.4) set(quality.scale, quality.share * 0.65);
			else if (quality.scale > 0.6) set(Math.max(0.6, quality.scale * 0.8), quality.share);
			else if (quality.share > 0.12) set(quality.scale, quality.share * 0.65);
			else return;
			trial = old;
		} else if (quick >= 3 && steps > 0 && (quality.scale < full || quality.share < 1)) {
			quick = 0;
			steps--;
			if (quality.scale < full) set(Math.min(full, quality.scale * 1.45), quality.share);
			else set(quality.scale, Math.min(1, quality.share * 1.8));
			trial = { ...old, up: true };
		}
	}
	/** One frame, and a look at whether the machine keeps up. */
	function frame(now) {
		if (gone || !light) return;
		if (now - last > 250) {
			t0 = now;
			n = slow = quick = 0;
			trial = null;
			best = 1e9;
			since = now;
		}
		const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
		last = now;
		tick(dt);
		paint(dt);
		n++;
		if (now - asked > 90) {
			asked = now;
			const a = performance.now();
			dev.queue.onSubmittedWorkDone().then(() => (best = Math.min(best, performance.now() - a)));
		}
		if (now - t0 < 900) return;
		const f = (n * 1000) / (now - t0),
			cost = best;
		n = 0;
		t0 = now;
		best = 1e9;
		if (oninfo)
			light
				.seen()
				.then((s) =>
					oninfo(
						`${dev.name} · ${W}×${H} · ${((s[3] * K) / 1e6).toFixed(1)} M · ${f.toFixed(0)} fps · ${cost.toFixed(0)} ms`
					)
				);
		if (now - since < 4000 || fixed || document.hidden) return; // the first seconds only load
		judge(f, cost);
	}
	// Getting ready in small bites, so whatever is on the page meanwhile keeps moving.
	const rest = () => new Promise((r) => setTimeout(r)),
		waitGl = async () => {
			const c = gl.getContext(),
				f = c.fenceSync(c.SYNC_GPU_COMMANDS_COMPLETE, 0);
			c.flush();
			for (let i = 0; i < 400 && c.getSyncParameter(f, c.SYNC_STATUS) !== c.SIGNALED; i++)
				await new Promise((r) => setTimeout(r, 8));
			c.deleteSync(f);
		};
	{
		// The cloak falls onto the shoulders in 200 steps: the first update asks for all of them at once, here they are done a few at a time.
		const { cloak } = figure,
			falls = [];
		cloak.step = (...a) => falls.push(a);
		figure.update(1 / 60, { x: 0, z: 0, heading: S.heading, speed: 0, eye: null });
		delete cloak.step;
		for (let i = 0; i < 200; i++) {
			cloak.step(...falls[i]);
			const q = i < 140 ? 0.93 : 0.8;
			for (let k = 0; k < cloak.v.length; k++) cloak.v[k] *= q;
			if (i % 6 === 5) await rest();
		}
		const maps = new Set([U.uNoise.value]);
		scene.traverse((o) => {
			for (const m of [o.material ?? []].flat())
				for (const u of Object.values(m.uniforms ?? {})) if (u.value?.isTexture) maps.add(u.value);
		});
		for (const m of maps) {
			gl.initTexture(m);
			await rest();
		}
		await waitGl();
		eye.projectionMatrix.makePerspective(-0.02, 0.02, 0.02, -0.02, 0.05, 400);
		gl.setViewport(0, 0, 64, 64);
		gl.setScissor(0, 0, 64, 64);
		gl.render(scene, eye);
		await waitGl();
	}
	return {
		S,
		cam,
		keys,
		figure,
		sound,
		quality,
		coming,
		place,
		log,
		name: dev.name,
		tick,
		paint,
		frame,
		resize,
		press,
		release,
		pointer,
		zoom,
		light: () => light,
		/** Something still moves by itself: the page must go on drawing (reduced motion stops when nothing does). */
		get busy() {
			return (
				keys.size > 0 ||
				!!hold ||
				S.speed > 0.01 ||
				S.still < 2.5 ||
				S.arrive > 0 ||
				figure.state.y > 0 ||
				(figure.seated > 0 && figure.seated < 1) ||
				coming.now > 0 ||
				S.slip > 0
			);
		},
		/** Reduced motion, on or off. */
		calm(on) {
			calmUser = on;
		},
		dispose() {
			gone = true;
			clearTimeout(rs);
			clearTimeout(hold?.timer);
			light?.destroy();
			sound.close();
			gl.dispose();
			gl.forceContextLoss();
			dev.destroy();
		}
	};
}
