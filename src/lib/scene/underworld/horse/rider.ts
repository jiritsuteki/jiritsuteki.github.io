import {
	BoxGeometry,
	ConeGeometry,
	CylinderGeometry,
	DoubleSide,
	Float32BufferAttribute,
	Group,
	Mesh,
	SphereGeometry,
	Vector3,
	type BufferGeometry,
	type Object3D
} from 'three';
import { displayColor } from '../../color';
import { merge, paint, REFLECT_LAYER, valleyMaterial, type ValleyUniforms } from '../materials';
import { FIGURE_FRAGMENT_BODY } from './figure';
import { MOTION } from './gait';

/**
 * The rider: a small procedural figure in a dark hooded cloak (no face, no detail to read),
 * seated on the horse's `Torso2` bone. One merged mesh, class figure; the cloak's lower hem
 * (`aSway`) trails back and lifts with speed and flutters on the wind.
 */

/** Lift above the bone (the bone sits inside the barrel of the horse). */
const SEAT_UP = 0.16;

const CLOAK = '#262b36';
const CLOAK_DEEP = '#1a1e27';
const HOOD_SHADOW = '#0b0d11';
const BOOT = '#16181d';

const VERTEX = /* glsl */ `
attribute vec3 aColor;
attribute float aSway;
uniform float uSpeed;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	vec3 p = position;
	float s = aSway * aSway;
	p.z -= s * (0.04 + 0.34 * uSpeed);
	p.y += s * 0.16 * uSpeed;
	p.x += s * sin(uTime * (2.0 + 6.0 * uSpeed) + position.y * 9.0) * (0.012 + 0.03 * uSpeed);
	vec4 world = modelMatrix * vec4(p, 1.0);
	vWorld = world.xyz;
	vColor = aColor;
	vNormal = normalize(mat3(modelMatrix) * normal);
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const FRAGMENT = /* glsl */ `
uniform float uReveal;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	vec3 albedo = vColor;
${FIGURE_FRAGMENT_BODY}
}
`;

/** The horse bone the rider sits on (the one place that binds to it is `attach`). */
export const SADDLE_BONE = 'Torso2';

export interface Rider {
	readonly root: Group;
	readonly mounted: boolean;
	/** Seats the rider on the horse: parented to `horseRoot`, following `model`'s saddle bone. */
	attach(horseRoot: Object3D, model: Object3D): void;
	/** Takes the rider off the horse (Phase 3C walks the figure on foot from here). */
	detach(): void;
	/**
	 * Follows the saddle while mounted; `speed01` = ground speed / gallop speed, `brake01` = how
	 * hard the horse is braking (0 … 1: the rider sits back).
	 */
	update(speed01: number, brake01?: number): void;
	dispose(): void;
}

function sway(g: BufferGeometry, top: number, bottom: number) {
	const pos = g.attributes.position;
	const out = new Float32Array(pos.count);
	for (let i = 0; i < pos.count; i++)
		out[i] = Math.min(1, Math.max(0, (top - pos.getY(i)) / (top - bottom)));
	g.setAttribute('aSway', new Float32BufferAttribute(out, 1));
	return g;
}

const still = (g: BufferGeometry) => sway(g, 1e3, 0);

export function createRider(uniforms: ValleyUniforms, reveal: { value: number }): Rider {
	const parts: BufferGeometry[] = [];
	const add = (g: BufferGeometry, hex: string) => parts.push(paint(g, displayColor(hex)));
	// Legs astride the barrel, boots below.
	for (const side of [-1, 1]) {
		const leg = new BoxGeometry(0.09, 0.32, 0.12);
		leg.rotateZ(side * 0.32);
		leg.translate(side * 0.2, -0.12, 0.04);
		add(still(leg), CLOAK_DEEP);
		const boot = new BoxGeometry(0.08, 0.1, 0.15);
		boot.translate(side * 0.25, -0.3, 0.07);
		add(still(boot), BOOT);
	}
	// Torso, leaning a touch forward.
	const torso = new CylinderGeometry(0.1, 0.13, 0.4, 8);
	torso.rotateX(0.12);
	torso.translate(0, 0.22, 0.01);
	add(still(torso), CLOAK_DEEP);
	// Head under a peaked hood; the hood's open front is the darkest patch.
	const head = new SphereGeometry(0.085, 8, 6);
	head.translate(0, 0.5, 0.03);
	add(still(head), HOOD_SHADOW);
	const hood = new ConeGeometry(0.12, 0.26, 8, 1, true);
	hood.rotateX(-0.25);
	hood.translate(0, 0.55, -0.015);
	add(still(hood), CLOAK);
	// Cloak: an open cone from the shoulders to below the seat, its hem free to trail.
	const cloak = new ConeGeometry(0.27, 0.62, 12, 4, true);
	cloak.translate(0, 0.12, -0.04);
	add(sway(cloak, 0.42, -0.19), CLOAK);
	for (const g of parts) if (!g.getAttribute('normal')) g.computeVertexNormals();

	const geometry = merge(parts, ['position', 'normal', 'aColor', 'aSway']);
	const speed = { value: 0 };
	const material = valleyMaterial(uniforms, {
		vertexShader: VERTEX,
		fragmentShader: FRAGMENT,
		uniforms: { uReveal: reveal, uSpeed: speed },
		side: DoubleSide
	});
	const mesh = new Mesh(geometry, material);
	mesh.frustumCulled = false;
	mesh.layers.enable(REFLECT_LAYER);
	const root = new Group();
	root.add(mesh);
	const seat = new Vector3();
	let horse: Object3D | null = null;
	let saddle: Object3D | null = null;

	return {
		root,
		get mounted() {
			return horse !== null;
		},
		attach(horseRoot, model) {
			horse = horseRoot;
			saddle = model.getObjectByName(SADDLE_BONE) ?? model;
			horseRoot.add(root);
		},
		detach() {
			horse = null;
			saddle = null;
			root.removeFromParent();
			root.rotation.x = 0;
		},
		update(speed01, brake01 = 0) {
			speed.value = speed01;
			if (!horse || !saddle) return;
			// The horse root's world matrix is current (the horse updates it before this call).
			horse.worldToLocal(saddle.getWorldPosition(seat));
			root.position.set(seat.x, seat.y + SEAT_UP, seat.z);
			root.rotation.x = MOTION.rider.forward * speed01 - MOTION.rider.back * brake01;
		},
		dispose() {
			geometry.dispose();
			material.dispose();
			root.removeFromParent();
		}
	};
}
