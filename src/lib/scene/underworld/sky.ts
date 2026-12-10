import { Mesh, PlaneGeometry } from 'three';
import { FALL } from './layout';
import { glslColor, KEEP_CLASS, valleyMaterial, type ValleyUniforms } from './materials';

/**
 * Soft luminous haze behind the fall's lip: the top of the fall seems to emerge from pale
 * ice-blue light, as in the reference. An additive Gaussian glow on a quad just behind the lip
 * (keep-class blending, no depth test, so no geometry edge ever cuts it); it is soft on every
 * side, peaks near #9fb6cc over the dark wall and fades out with the fog transition.
 */

const CENTRE = { x: FALL.x, y: FALL.lipY + 0.15, z: FALL.lipZ - 0.5 };
const f2 = (n: number) => n.toFixed(2);

const VERTEX = /* glsl */ `
varying vec2 vLocal;
void main() {
	vec4 world = modelMatrix * vec4(position, 1.0);
	vLocal = world.xy - vec2(${f2(CENTRE.x)}, ${f2(CENTRE.y)});
	gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vLocal;
void main() {
	// Wider than tall; it reaches higher above the lip than down over the fall.
	float sy = vLocal.y > 0.0 ? 0.95 : 0.55;
	vec2 q = vLocal / vec2(${f2(FALL.halfWidth * 0.95)}, sy);
	float drift = 1.0 + 0.12 * sin(vLocal.x * 1.7 + uTime * 0.07) * sin(vLocal.y * 2.3 - uTime * 0.05);
	float a = exp(-dot(q, q) * drift) * (1.0 - fogTransition());
	KEEP_OUT(vec3(${glslColor('#8ea6be')}) * a);
}
`;

export function createSkyGlow(uniforms: ValleyUniforms) {
	const geometry = new PlaneGeometry(FALL.halfWidth * 5, 5.5);
	geometry.translate(CENTRE.x, CENTRE.y + 0.6, CENTRE.z);
	geometry.deleteAttribute('normal');
	geometry.deleteAttribute('uv');
	const material = valleyMaterial(uniforms, {
		vertexShader: VERTEX,
		fragmentShader: FRAGMENT,
		...KEEP_CLASS,
		depthTest: false
	});
	const mesh = new Mesh(geometry, material);
	mesh.renderOrder = 2;
	return mesh;
}
