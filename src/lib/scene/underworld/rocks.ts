import { IcosahedronGeometry, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { displayColor } from '../color';
import { paint } from './materials';
import { heightAt, vnoise } from './terrain';

/**
 * Two rock masses framing the waterfall (noise-displaced icosahedron clusters) and taller
 * cliff strips behind them, plus a few strays. Dark slate/charcoal with moss on top faces and
 * on the wet edges toward the fall. Returned as lit geometries for one merged draw.
 */

type Blob = [x: number, z: number, sx: number, sy: number, sz: number, lift: number, yaw: number];

const MASSES: Blob[] = [
	// Left mass framing the fall, stepping up into the cliff
	[-2.4, -9.2, 1.2, 3.4, 1.2, 0.5, 0.3],
	[-3.8, -8.4, 1.8, 2.4, 1.6, 0.0, 1.1],
	[-5.5, -9.0, 2.1, 3.2, 1.8, 0.2, 0.4],
	[-3.3, -10.9, 1.6, 4.4, 1.4, 1.0, 0.8],
	[-7.4, -9.9, 2.4, 3.4, 2.0, 0.4, 2.0],
	[-6.6, -7.2, 1.2, 1.1, 1.1, 0.0, 0.9],
	// Right mass
	[2.5, -9.1, 1.2, 3.6, 1.2, 0.5, -0.4],
	[4.0, -8.2, 1.9, 2.6, 1.7, 0.0, 0.9],
	[5.7, -9.2, 2.2, 3.0, 1.9, 0.2, 2.4],
	[3.4, -11.0, 1.6, 4.6, 1.4, 1.1, -0.7],
	[7.6, -9.6, 2.3, 3.2, 2.0, 0.3, 1.6],
	[6.9, -7.0, 1.1, 1.0, 1.0, 0.0, 0.3],
	// Cliff strips behind, across the top of the frame
	[-9.5, -12.4, 3.2, 5.0, 2.0, 1.5, 0.2],
	[-5.6, -12.8, 2.8, 5.4, 1.8, 1.8, 1.4],
	[5.8, -12.9, 2.9, 5.4, 1.8, 1.8, 2.2],
	[9.6, -12.2, 3.1, 5.0, 2.0, 1.5, 0.7],
	[0.0, -12.9, 2.6, 2.4, 1.6, 2.2, 0.5],
	// Strays and pool-edge stones
	[-9.8, 2.2, 0.9, 0.7, 0.8, 0.0, 0.6],
	[10.5, -3.6, 1.0, 0.8, 0.9, 0.0, 1.9],
	[-2.0, -7.6, 0.6, 0.45, 0.55, 0.0, 0.2],
	[2.2, -7.4, 0.5, 0.4, 0.5, 0.0, 1.3]
];

export function createRockGeometries(lowTier: boolean): BufferGeometry[] {
	const slate = displayColor('#3c414b');
	const charcoal = displayColor('#2d3139');
	const moss = displayColor('#2e402f');
	const wet = displayColor('#232b36');
	const out: BufferGeometry[] = [];
	const m = new Matrix4();
	const q = new Quaternion();
	const v = new Vector3();
	MASSES.forEach(([x, z, sx, sy, sz, lift, yaw], k) => {
		const geometry = new IcosahedronGeometry(1, lowTier ? 1 : 2);
		const pos = geometry.attributes.position;
		for (let i = 0; i < pos.count; i++) {
			v.fromBufferAttribute(pos, i);
			// Same position → same displacement, so the non-indexed mesh stays closed.
			const n =
				vnoise(v.x * 1.1 + k * 7.1, v.z * 1.1 + v.y * 1.4) * 0.7 +
				vnoise(v.x * 3.7 - k, v.y * 3.7 + v.z) * 0.3;
			v.multiplyScalar(0.62 + 0.75 * n);
			// Flatten the base so rocks sit in the ground.
			if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.3;
			pos.setXYZ(i, v.x, v.y, v.z);
		}
		q.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
		// Seat on the lower (front) ground so no gap shows under the downhill side.
		const ground = Math.min(heightAt(x, z), heightAt(x, z + sz * 0.9));
		m.compose(new Vector3(x, ground + sy * 0.2 + lift, z), q, new Vector3(sx, sy, sz));
		geometry.applyMatrix4(m);
		geometry.computeVertexNormals();
		const normal = geometry.attributes.normal;
		const world = geometry.attributes.position;
		paint(geometry, (i) => {
			const face = Math.floor(i / 3);
			const c = (face * 7) % 5 === 0 ? slate.clone() : charcoal.clone();
			const px = world.getX(i);
			const py = world.getY(i);
			// Wet edges: faces turned toward the fall and low near the pool.
			const towardFall = Math.max(0, -Math.sign(px) * normal.getX(i)) * (Math.abs(px) < 5 ? 1 : 0);
			const wetness = Math.min(1, towardFall * 1.3 + (py < 0.6 && Math.abs(px) < 6 ? 0.4 : 0));
			c.lerp(wet, wetness * 0.8);
			// Moss on top faces and in streaks on the wet side.
			const mossy = normal.getY(i) > 0.55 || (wetness > 0.5 && (face * 13) % 4 === 0);
			return mossy ? c.lerp(moss, 0.75) : c;
		});
		out.push(geometry);
	});
	return out;
}
