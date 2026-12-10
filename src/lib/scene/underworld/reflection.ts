import {
	LinearFilter,
	Matrix4,
	PerspectiveCamera,
	Plane,
	RGBAFormat,
	UnsignedByteType,
	Vector2,
	Vector3,
	Vector4,
	WebGLRenderTarget,
	type Object3D,
	type WebGLRenderer
} from 'three';
import { REFLECT_LAYER } from './materials';

/**
 * Planar reflection about the horizontal plane y = `level` (desktop only). A mirror camera
 * renders only `REFLECT_LAYER` into a ¼-resolution target (half width, half height of the
 * drawing buffer, capped) with an oblique near plane so nothing below the water leaks in.
 * `matrix` maps a world position to the target's projective uv (sample with xy / w).
 * The main camera is never modified (its layers stay as they are); the bound render target and
 * `autoClear` are restored after the pass.
 */
export interface PlanarReflection {
	readonly target: WebGLRenderTarget;
	readonly matrix: Matrix4;
	update(renderer: WebGLRenderer, scene: Object3D, camera: PerspectiveCamera): void;
	dispose(): void;
}

const MAX_WIDTH = 960;

export function createPlanarReflection(level: number, scale = 0.5): PlanarReflection {
	const target = new WebGLRenderTarget(1, 1, {
		format: RGBAFormat,
		type: UnsignedByteType,
		minFilter: LinearFilter,
		magFilter: LinearFilter,
		generateMipmaps: false,
		depthBuffer: true,
		stencilBuffer: false
	});
	const mirror = new PerspectiveCamera();
	mirror.layers.set(REFLECT_LAYER);
	mirror.matrixAutoUpdate = true;
	const matrix = new Matrix4();
	const bias = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
	const size = new Vector2();
	const eye = new Vector3();
	const look = new Vector3();
	const up = new Vector3();
	const plane = new Plane();
	const normal = new Vector3(0, 1, 0);
	const point = new Vector3(0, level, 0);
	const clip = new Vector4();
	const q = new Vector4();

	return {
		target,
		matrix,
		update(renderer, scene, camera) {
			renderer.getDrawingBufferSize(size);
			const k = Math.min(scale, MAX_WIDTH / Math.max(1, size.x));
			const w = Math.max(1, Math.round(size.x * k));
			const h = Math.max(1, Math.round(size.y * k));
			if (target.width !== w || target.height !== h) target.setSize(w, h);

			camera.updateMatrixWorld();
			eye.setFromMatrixPosition(camera.matrixWorld);
			if (eye.y <= level) return;
			// Mirror the eye, the look point and the up vector about the plane.
			look.set(0, 0, -1).transformDirection(camera.matrixWorld).add(eye);
			up.set(0, 1, 0).transformDirection(camera.matrixWorld);
			mirror.position.set(eye.x, 2 * level - eye.y, eye.z);
			mirror.up.set(up.x, -up.y, up.z);
			mirror.lookAt(look.x, 2 * level - look.y, look.z);
			mirror.updateMatrixWorld();
			mirror.projectionMatrix.copy(camera.projectionMatrix);

			matrix.copy(bias).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);

			// Oblique near plane = the water plane (Lengyel), in mirror view space.
			plane.setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(mirror.matrixWorldInverse);
			clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
			const e = mirror.projectionMatrix.elements;
			q.set(
				(Math.sign(clip.x) + e[8]) / e[0],
				(Math.sign(clip.y) + e[9]) / e[5],
				-1,
				(1 + e[10]) / e[14]
			);
			clip.multiplyScalar(2 / clip.dot(q));
			e[2] = clip.x;
			e[6] = clip.y;
			e[10] = clip.z + 1;
			e[14] = clip.w;
			mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();

			const previous = renderer.getRenderTarget();
			const autoClear = renderer.autoClear;
			renderer.autoClear = true;
			renderer.setRenderTarget(target);
			renderer.render(scene, mirror);
			renderer.setRenderTarget(previous);
			renderer.autoClear = autoClear;
		},
		dispose() {
			target.dispose();
		}
	};
}
