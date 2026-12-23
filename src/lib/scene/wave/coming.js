// @ts-nocheck
// coming.js : the wave you cannot run to. Sit down and wait: it comes, rolls over you, its lines turn into speed while you do not move;
// then the light goes out, you are left alone for a moment, and you wake somewhere else.
const ss = (x, a, b) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
export const COME = { wait: 4, roll: 15, rush: 19, dark: 21.4, alone: 23.6, end: 25 };
export function createComing(S, calm) {
	let c = 0,
		wake = 99,
		asked = true;
	const o = {
		tight: 0,
		hurry: 0,
		white: 0,
		rush: 0,
		/** the light of the world */ light: 1,
		/** the figure's own */ dim: 1,
		/** Past the point where you could still get up. */
		get held() {
			return c > COME.roll - 0.5;
		},
		get now() {
			return c;
		},
		get waking() {
			return wake;
		},
		/** One frame. Returns true in the dark moment in which the place changes. */
		step(dt, seated) {
			if (seated < 0.2) asked = true;
			let changed = false;
			if (c >= COME.roll - 0.5 || (asked && seated > 0.95 && S.still > COME.wait)) c += dt;
			else c = Math.max(0, c - dt * 3.5);
			if (c >= COME.end) {
				c = 0;
				wake = 0;
				o.rush = 0;
				asked = false;
				S.t += 1000;
				S.still = 0;
				S.heart = 0;
				changed = true;
			}
			wake += dt;
			o.tight = ss(c, 0, COME.roll);
			o.hurry = calm() ? 0 : ss(c, COME.roll - 2.5, COME.rush);
			o.white = ss(c, COME.roll, COME.rush);
			o.rush += dt * 30 * o.hurry * o.hurry;
			o.light = (1 - ss(c, COME.rush, COME.dark)) * ss(wake, 0.6, 6);
			o.dim = (1 - ss(c, COME.dark + 0.8, COME.alone)) * ss(wake, 1.5, 5);
			return changed;
		}
	};
	return o;
}
