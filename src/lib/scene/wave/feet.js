// @ts-nocheck
// feet.js : feet on the hill. The body stays upright and whole; only the legs bend until each sole meets its own ground.
import * as THREE from 'three';
const { clamp, lerp, smoothstep } = THREE.MathUtils,
	V = () => new THREE.Vector3(),
	Q = () => new THREE.Quaternion(),
	UP = new THREE.Vector3(0, 1, 0);

/** height(x, z): the ground. Call after figure.update(); returns how far the whole figure moves up or down from the ground under its middle. */
export function createFeet(figure) {
	const B = figure.bones,
		legs = ['l', 'r'].map((s) => ({
			th: B[`thigh_${s}`],
			ca: B[`calf_${s}`],
			fo: B[`foot_${s}`],
			h: V(),
			k: V(),
			f: V(),
			goal: V(),
			rise: 0
		})),
		a = V(),
		b = V(),
		n = V(),
		q = Q(),
		w = Q(),
		keep = Q(),
		tilt = Q();
	let drop = 0;
	/** Turns a bone so that its child, now in direction from, lies in direction to (world). */
	const point = (bone, from, to) => {
		q.setFromUnitVectors(from.normalize(), to.normalize());
		bone.getWorldQuaternion(w).premultiply(q);
		bone.quaternion.copy(bone.parent.getWorldQuaternion(q).invert().multiply(w));
		bone.updateMatrixWorld(true);
	};
	return (dt, height, middle, weight) => {
		for (const l of legs) {
			l.fo.getWorldPosition(l.f);
			l.rise = height(l.f.x, l.f.z) - middle;
		}
		const low = Math.min(legs[0].rise, legs[1].rise) * 0.8 * weight;
		drop += (low - drop) * (1 - Math.exp(-dt * 14));
		if (weight > 0.001)
			for (const l of legs) {
				l.th.getWorldPosition(l.h);
				l.ca.getWorldPosition(l.k);
				const L1 = l.h.distanceTo(l.k),
					L2 = l.k.distanceTo(l.f),
					lift = clamp(l.rise * weight - drop, -0.12, 0.42);
				l.goal.copy(l.f);
				l.goal.y += lift;
				l.fo.getWorldQuaternion(keep);
				// knee: in the plane of the leg as it is, bent by the new length
				a.copy(l.goal).sub(l.h);
				const D = Math.min(a.length(), (L1 + L2) * 0.998),
					was = b.copy(l.f).sub(l.h).normalize();
				a.normalize();
				n.copy(l.k).sub(l.h);
				n.addScaledVector(was, -n.dot(was));
				if (n.lengthSq() < 1e-5)
					n.set(Math.sin(figure.facing ?? 0), 0, Math.cos(figure.facing ?? 0));
				n.addScaledVector(a, -n.dot(a)).normalize();
				const c = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1),
					knee = b
						.copy(l.h)
						.addScaledVector(a, L1 * c)
						.addScaledVector(n, L1 * Math.sqrt(1 - c * c));
				l.goal.copy(l.h).addScaledVector(a, D);
				const to = l.goal,
					k2 = V().copy(knee);
				point(l.th, l.k.sub(l.h), a.copy(k2).sub(l.h));
				l.ca.getWorldPosition(l.k);
				point(l.ca, b.copy(l.fo.getWorldPosition(b)).sub(l.k), a.copy(to).sub(l.k));
				// the sole lies on the slope while it carries weight
				const e = 0.12,
					x = l.f.x,
					z = l.f.z;
				n.set(
					height(x - e, z) - height(x + e, z),
					2 * e,
					height(x, z - e) - height(x, z + e)
				).normalize();
				tilt.setFromUnitVectors(UP, n);
				q.identity().slerp(tilt, weight * lerp(1, 0.25, smoothstep(l.f.y, 0.1, 0.28)));
				keep.premultiply(q);
				l.fo.quaternion.copy(l.fo.parent.getWorldQuaternion(w).invert().multiply(keep));
				l.fo.updateMatrixWorld(true);
			}
		return drop;
	};
}
