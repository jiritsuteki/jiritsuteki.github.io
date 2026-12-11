import { BoxGeometry, Vector3, type BufferGeometry } from 'three';
import { displayColor } from '../color';
import { placer, tone } from './houses';
import { paint, surface } from './materials';
import { groundAt } from './terrain';
import { GATE, hash2, rotate } from './world-map';

/**
 * The Sealed Gate (Phase 3B) at the end of the spur down to the south boundary: two weathered
 * pillars of cut stone, a broken lintel (one piece still spanning, one fallen), and ruined walls
 * running off both sides into the forest, lower and gappier the further they go. Lit geometry,
 * one draw. The seal in its mouth is `seal.ts`; the walls' collision is one strip in the nav
 * grid and the controller's soft block stops the horse gently before it.
 */

export function createGate() {
	const lit: BufferGeometry[] = [];
	const ruin = displayColor('#262b33');
	const dark = displayColor('#1b1f26');
	const ground = groundAt(GATE.x, GATE.z);
	const place = placer(GATE.x, 0, GATE.z, GATE.angle);
	/** Ground height under a local point (the walls follow the rising forest floor). */
	const floor = (lx: number, lz: number) => {
		const [ox, oz] = rotate(lx, lz, GATE.angle);
		return groundAt(GATE.x + ox, GATE.z + oz);
	};
	const add = (g: BufferGeometry, k: number, rim = 0.75) =>
		lit.push(surface(paint(g, tone(k < 0.5 ? dark : ruin, 0.8 + 0.4 * k)), [0, rim]));
	const stone = (w: number, h: number, d: number, at: Vector3, yaw = 0, roll = 0) => {
		const g = new BoxGeometry(w, h, d);
		if (roll) g.rotateZ(roll);
		if (yaw) g.rotateY(yaw);
		return place(g, at);
	};

	const course = 0.36;
	const side = GATE.opening / 2 + 0.34;
	const tall = 3.0;
	// Pillars: courses of slightly uneven blocks, a little worn toward the top.
	for (const sx of [-1, 1]) {
		const base = floor(sx * side, 0) - 0.12;
		const n = Math.round(tall / course);
		for (let k = 0; k < n; k++) {
			const h = hash2(sx + 3, k);
			const w = 0.68 * (0.95 + 0.08 * h) * (k === n - 1 && sx > 0 ? 0.8 : 1);
			const y = base + k * course + course / 2;
			const at = new Vector3(sx * side + (h - 0.5) * 0.05, y, (hash2(k, sx) - 0.5) * 0.04);
			add(stone(w, course * 0.94, 0.62, at, (h - 0.5) * 0.12), hash2(k + 9, sx));
		}
		// Plinth.
		add(stone(0.86, 0.3, 0.8, new Vector3(sx * side, base + 0.08, 0)), 0.3, 0.6);
	}
	// Lintel: the left piece still rests on its pillar and breaks off past the middle; the rest
	// lies tilted in front of the mouth.
	const top = floor(-side, 0) - 0.12 + Math.round(tall / course) * course;
	add(stone(1.55, 0.4, 0.66, new Vector3(-side + 0.62, top + 0.2, 0), 0, 0.03), 0.6, 0.85);
	add(stone(0.3, 0.32, 0.6, new Vector3(-side + 1.48, top + 0.14, 0.02), 0.2, -0.35), 0.4, 0.85);
	const fallenY = floor(0.9, -1.1) + 0.16;
	add(stone(1.1, 0.36, 0.6, new Vector3(0.9, fallenY, -1.1), 0.7, 0.14), 0.5);
	add(stone(0.34, 0.26, 0.3, new Vector3(-0.4, floor(-0.4, -1.4) + 0.1, -1.4), 1.1, 0.3), 0.7);
	// Walls on both sides: block columns stepping down and breaking up toward the forest.
	const block = 0.56;
	for (const sx of [-1, 1]) {
		for (let lx = side + 0.62; lx < GATE.wall; lx += block) {
			const t = (lx - side) / (GATE.wall - side);
			const h = hash2(lx * 3.1, sx);
			const rows = Math.max(0, Math.round((1 - t) * 5 + (h - 0.5) * 2.2));
			const base = floor(sx * lx, 0.1) - 0.15;
			for (let k = 0; k < rows; k++) {
				const hk = hash2(lx + k * 1.7, sx * 2);
				// Gaps: blocks missing from the upper courses.
				if (k > 0 && hk < 0.22) continue;
				const at = new Vector3(sx * lx, base + k * course + course / 2, 0.1 + (hk - 0.5) * 0.1);
				add(stone(block * 0.95, course * 0.92, 0.5, at, (hk - 0.5) * 0.14), hk);
			}
			// Rubble at the foot now and then.
			if (h > 0.7) {
				const at = new Vector3(sx * (lx + 0.2), floor(sx * (lx + 0.2), -0.5) + 0.08, -0.5);
				add(stone(0.38, 0.24, 0.32, at, h * 4, (h - 0.5) * 0.6), h);
			}
		}
	}
	return {
		lit,
		/** World centre of the gate's mouth (where the seal sits) and its radius. */
		seal: { centre: new Vector3(GATE.x, ground + 1.32, GATE.z), radius: GATE.opening * 0.5 + 0.05 }
	};
}
