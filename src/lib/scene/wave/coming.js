// @ts-nocheck
// coming.js : from one place to the next, without moving. Sit down and wait: the threads begin to run inside themselves, some of them leave the ground and
// wind around you, the world goes out from the far end towards you, and only you are left, white in the black. Then another place is drawn outwards from where you sit.
const ss = (x, a, b) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
export const COME = {
	wait: 3.5,
	wind: 3,
	sure: 11,
	shut: 10.5,
	white: 14.5,
	change: 17,
	open: 18.5,
	free: 22,
	end: 30
};
export const WIDE = 420; // the light reaches everywhere
export function createComing(S, calm) {
	let c = 0,
		asked = true,
		done = true;
	const o = {
		/** 0..1 the threads wind around the figure, 1..2 they let go and run outwards */ wrap: 0,
		hurry: 0,
		white: 0,
		rush: 0,
		/** how near the eye has come */ near: 0,
		/** how far from the figure the world can be seen */ reach: WIDE,
		/** the light of the world, for the sound */ light: 1,
		/** Past the point where you could still get up. */
		get held() {
			return c >= COME.sure && c < COME.free;
		},
		get now() {
			return c;
		},
		/** One frame. Returns true in the dark moment in which the place changes. */
		step(dt, seated) {
			if (seated < 0.2) asked = true;
			let changed = false;
			if (c >= COME.sure || (asked && seated > 0.95 && S.still > COME.wait)) c += dt;
			else c = Math.max(0, c - dt * 3.5);
			if (c < COME.change) done = false;
			else if (!done) {
				done = true;
				changed = true;
				S.t += 1000;
				S.heart = 0;
			}
			if (c >= COME.end) {
				c = 0;
				asked = false;
				S.still = Math.min(S.still, 1);
			}
			const back = 1 - ss(c, COME.open, COME.end - 3);
			o.near = ss(c, 0, COME.shut) * (1 - ss(c, COME.open, COME.end));
			o.hurry = calm() ? 0 : ss(c, 0, COME.shut) * back;
			o.rush += dt * 30 * o.hurry * o.hurry;
			o.wrap =
				c <= 0 ? 0 : ss(c, COME.wind, COME.white - 1) + ss(c, COME.open - 0.6, COME.free + 1.5);
			if (o.wrap >= 2) o.wrap = 0;
			o.white = ss(c, COME.wind + 5, COME.white) * (1 - ss(c, COME.open + 1, COME.free + 3));
			const shut = Math.min(1, Math.max(0, (c - COME.shut) / (COME.white - COME.shut))),
				open = Math.min(1, Math.max(0, (c - COME.open) / (COME.end - COME.open)));
			o.reach =
				c <= COME.shut
					? WIDE
					: c < COME.open
						? WIDE * Math.pow(1 - shut, 3.2)
						: WIDE * Math.pow(open, 2.2);
			o.light = c < COME.open ? 1 - ss(c, COME.shut, COME.white) : ss(c, COME.open, COME.end - 3);
			return changed;
		}
	};
	return o;
}
