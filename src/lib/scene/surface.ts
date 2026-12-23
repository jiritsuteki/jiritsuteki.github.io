import {
	AdditiveBlending,
	BackSide,
	BufferGeometry,
	Color,
	Float32BufferAttribute,
	InstancedMesh,
	Mesh,
	NormalBlending,
	PerspectiveCamera,
	Points,
	Scene,
	ShaderMaterial,
	SphereGeometry,
	Vector3,
	type WebGLRenderer
} from 'three';
import { displayColor } from './color';
import { createFieldInstances, FIELD, type FieldInstances } from './flower-geometry';
import {
	FLOWER_FRAGMENT,
	FLOWER_VERTEX,
	FOG_COVER_FRAGMENT,
	FOG_COVER_VERTEX,
	SKY_FRAGMENT,
	SKY_VERTEX,
	STAR_FRAGMENT,
	STAR_VERTEX
} from './flower-shaders';
import { DIVE, ease } from './timing';
import type { SceneLayer } from './types';

export const NIGHT = '#050507';
const BASE_EYE = new Vector3(0, 1.3, FIELD.cameraZ);
const BASE_TARGET = new Vector3(0, 0.95, -30);

const easeIn = (t: number) => t * t;

export interface SurfaceLayer extends SceneLayer {
	readonly flowerCount: number;
}

export function createSurfaceLayer(options: { flowers: number; dark: string }): SurfaceLayer {
	const scene = new Scene();
	scene.background = new Color(NIGHT);
	const camera = new PerspectiveCamera(50, 1, 0.05, 160);
	const parallax = { x: 0, y: 0 };
	const target = new Vector3();
	let dive = 0;
	let reduced = false;
	let time = 0;
	// Shared by every Surface material: the dive's last stretch sinks into the swap colour.
	const sink = { value: 0 };
	const fog = { value: displayColor(options.dark) };

	const skyGeometry = new SphereGeometry(140, 32, 16);
	const skyMaterial = new ShaderMaterial({
		vertexShader: SKY_VERTEX,
		fragmentShader: SKY_FRAGMENT,
		uniforms: {
			uTop: { value: new Color('#040406') },
			uHorizon: { value: new Color('#1d1d24') },
			uGround: { value: new Color('#020203') },
			uFog: fog,
			uSink: sink
		},
		side: BackSide,
		depthWrite: false
	});
	const sky = new Mesh(skyGeometry, skyMaterial);
	sky.renderOrder = -2;
	sky.frustumCulled = false;
	scene.add(sky);

	// Faint stars on the upper dome (~15% average brightness).
	const starCount = 520;
	const starPositions = new Float32Array(starCount * 3);
	const starGlow = new Float32Array(starCount);
	let seed = 11;
	const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
	for (let i = 0; i < starCount; i++) {
		const azimuth = (rand() - 0.5) * Math.PI * 1.3;
		const elevation = 0.04 + Math.pow(rand(), 0.8) * 0.9;
		const radius = 100;
		starPositions[i * 3] = Math.sin(azimuth) * Math.cos(elevation) * radius;
		starPositions[i * 3 + 1] = Math.sin(elevation) * radius;
		starPositions[i * 3 + 2] = -Math.cos(azimuth) * Math.cos(elevation) * radius;
		starGlow[i] = 0.06 + Math.pow(rand(), 3) * 0.34;
	}
	const starGeometry = new BufferGeometry();
	starGeometry.setAttribute('position', new Float32BufferAttribute(starPositions, 3));
	starGeometry.setAttribute('aGlow', new Float32BufferAttribute(starGlow, 1));
	const starMaterial = new ShaderMaterial({
		vertexShader: STAR_VERTEX,
		fragmentShader: STAR_FRAGMENT,
		uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 }, uSink: sink },
		transparent: true,
		depthWrite: false,
		blending: AdditiveBlending
	});
	const stars = new Points(starGeometry, starMaterial);
	stars.renderOrder = -1;
	stars.frustumCulled = false;
	scene.add(stars);

	let field: FieldInstances | null = null;
	let flowers: InstancedMesh | null = null;
	let spread = 0;
	const flowerMaterial = new ShaderMaterial({
		vertexShader: FLOWER_VERTEX,
		fragmentShader: FLOWER_FRAGMENT,
		uniforms: {
			uTime: { value: 0 },
			uWind: { value: 1 },
			uDive: { value: 0 },
			uHaze: { value: new Color('#4a4a55') },
			uFog: fog,
			uSink: sink
		},
		transparent: true,
		depthTest: false,
		depthWrite: false,
		blending: NormalBlending
	});

	// Final full-screen fog cover (one non-instanced triangle, drawn only while sinking), so
	// p = 1 is exactly the swap colour whatever the meadow shaders left on screen.
	const coverGeometry = new BufferGeometry();
	coverGeometry.setAttribute(
		'position',
		new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)
	);
	const coverMaterial = new ShaderMaterial({
		vertexShader: FOG_COVER_VERTEX,
		fragmentShader: FOG_COVER_FRAGMENT,
		uniforms: { uFog: fog, uSink: sink },
		transparent: true,
		depthTest: false,
		depthWrite: false,
		blending: NormalBlending
	});
	const cover = new Mesh(coverGeometry, coverMaterial);
	cover.renderOrder = 10;
	cover.frustumCulled = false;
	cover.visible = false;
	scene.add(cover);

	/** (Re)plants the meadow for the screen shape; only runs when portrait ↔ landscape flips. */
	function plant(nextSpread: number) {
		if (nextSpread === spread) return;
		spread = nextSpread;
		if (flowers) {
			scene.remove(flowers);
			flowers.dispose();
		}
		field?.geometry.dispose();
		field = createFieldInstances(options.flowers, spread);
		const mesh = new InstancedMesh(field.geometry, flowerMaterial, field.count);
		field.matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
		mesh.instanceMatrix.needsUpdate = true;
		// The shader moves instances (wind, dive); culling by static bounds would pop flowers.
		mesh.frustumCulled = false;
		scene.add(mesh);
		flowers = mesh;
	}

	function placeCamera() {
		const fall = easeIn(dive);
		camera.position.set(
			BASE_EYE.x + parallax.x * 0.35,
			BASE_EYE.y + parallax.y * 0.12 - fall * 1.05,
			BASE_EYE.z - fall * 3.4
		);
		target.set(
			BASE_TARGET.x + parallax.x * 1.2,
			BASE_TARGET.y + parallax.y * 0.5 - fall * 6,
			BASE_TARGET.z
		);
		camera.lookAt(target);
	}

	return {
		get flowerCount() {
			return field?.count ?? 0;
		},
		init() {
			placeCamera();
		},
		resize(width, height, dpr) {
			camera.aspect = width / Math.max(1, height);
			// Portrait screens get a wider vertical field so the meadow still reads as a field.
			const portrait = camera.aspect < 0.8;
			camera.fov = portrait ? 62 : 50;
			camera.updateProjectionMatrix();
			plant(portrait ? 0.45 : 0.95);
			starMaterial.uniforms.uPixelRatio.value = dpr;
		},
		update(now, dt, input) {
			if (!reduced) time += dt;
			const aim = reduced || !input.active ? { x: 0, y: 0 } : input;
			const k = reduced ? 1 : 1 - Math.exp(-dt * 2.5);
			parallax.x += (aim.x - parallax.x) * k;
			parallax.y += (aim.y - parallax.y) * k;
			flowerMaterial.uniforms.uTime.value = time;
			flowerMaterial.uniforms.uWind.value = reduced ? 0 : 1;
			flowerMaterial.uniforms.uDive.value = dive;
			starMaterial.uniforms.uTime.value = time;
			placeCamera();
		},
		render(renderer: WebGLRenderer) {
			renderer.render(scene, camera);
		},
		setTransition(p: number) {
			// Rising plays the same dive backwards, so the direction needs no separate curve.
			dive = Math.min(1, Math.max(0, p));
			sink.value = ease.smooth(DIVE.sinkFrom, 1, dive);
			cover.visible = sink.value > 0;
		},
		setReducedMotion(value) {
			reduced = value;
		},
		dispose() {
			scene.remove(sky, stars, cover);
			if (flowers) scene.remove(flowers);
			coverGeometry.dispose();
			coverMaterial.dispose();
			skyGeometry.dispose();
			skyMaterial.dispose();
			starGeometry.dispose();
			starMaterial.dispose();
			field?.geometry.dispose();
			flowerMaterial.dispose();
			flowers?.dispose();
		}
	};
}
