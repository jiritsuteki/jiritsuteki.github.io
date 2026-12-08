/**
 * GLSL for the Surface meadow. ShaderMaterial (not Raw) so three.js injects the standard
 * uniforms and, for an InstancedMesh, `instanceMatrix` under USE_INSTANCING.
 * Wind and the dive burst run entirely here: no per-frame CPU matrix updates.
 */

export const FLOWER_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform float uDive;

attribute vec3 aColor;
attribute float aPhase;
attribute float aKind;
attribute float aSpin;
attribute float aTilt;

varying vec2 vUv;
varying vec3 vColor;
varying float vKind;
varying float vFog;
varying float vAlpha;

void main() {
	vec4 world = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
	float size = length(instanceMatrix[0].xyz);

	// Wind: a slow travelling gust modulates a per-flower sway.
	float gust = 0.55 + 0.45 * sin(world.x * 0.16 + world.z * 0.05 - uTime * 0.8);
	float sway = sin(uTime * 1.6 + aPhase * 6.2831 + world.x * 0.55 + world.z * 0.3);
	world.x += sway * 0.045 * uWind * gust;
	world.y += cos(uTime * 1.25 + aPhase * 9.0) * 0.01 * uWind;

	vec4 view = viewMatrix * world;
	float depth = -view.z;

	// Dive: flowers close to the camera are flung outward and upward past the lens.
	float d = uDive * uDive;
	float close = 1.0 - smoothstep(0.3, 6.5, depth);
	vec2 away = view.xy + vec2(0.0001, 0.0002);
	away = away / max(length(away), 0.0001);
	view.xy += away * d * close * 2.2;
	view.y += d * close * 1.3;

	float angle = aSpin + sway * 0.22 * uWind * gust + uDive * (aPhase - 0.5) * 4.0;
	float c = cos(angle);
	float s = sin(angle);
	vec2 corner = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
	corner.y *= aTilt;
	view.xy += corner * size * (1.0 + d * close * 1.8);

	gl_Position = projectionMatrix * view;

	vUv = position.xy;
	vColor = aColor;
	vKind = aKind;
	vFog = smoothstep(2.5, 34.0, depth);
	vAlpha = (1.0 - smoothstep(70.0, 94.0, depth)) * smoothstep(0.12, 0.45, depth);
}
`;

export const FLOWER_FRAGMENT = /* glsl */ `
uniform vec3 uHaze;

varying vec2 vUv;
varying vec3 vColor;
varying float vKind;
varying float vFog;
varying float vAlpha;

void main() {
	vec2 p = vUv;
	float r = length(p);
	float aa = max(fwidth(r) * 1.25, 0.002);
	vec3 col;
	float alpha;

	if (vKind < 0.5) {
		// Five rounded petals with narrow notches, one petal pointing up.
		float a = atan(p.y, p.x) - 1.5708;
		float lobe = pow(abs(cos(2.5 * a)), 0.55);
		float radius = 0.26 + 0.7 * lobe;
		alpha = smoothstep(-aa, aa, radius - r);
		float t = clamp(r / radius, 0.0, 1.0);
		vec3 white = vec3(0.97, 0.97, 1.0);
		col = mix(white, vColor, smoothstep(0.15, 0.95, t));
		col *= 0.78 + 0.22 * lobe;
		col *= 0.86 + 0.14 * (1.0 - t);
		float centre = 1.0 - smoothstep(0.07, 0.16, r);
		col = mix(col, vec3(1.0, 0.92, 0.7), centre * 0.75);
	} else {
		// Leaf: a slim lens shape.
		vec2 q = vec2(p.x * 3.4, p.y);
		float leaf = 0.95 - length(q);
		alpha = smoothstep(-aa * 3.4, aa * 3.4, leaf) * 0.85;
		col = vColor * (0.8 + 0.4 * (p.y * 0.5 + 0.5));
	}

	col = mix(col, uHaze, vFog * 0.82);
	alpha *= vAlpha;
	if (alpha < 0.01) discard;
	gl_FragColor = vec4(col, alpha);
}
`;

export const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
	vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Night sky: near-black zenith, a faint haze band on the horizon, black ground. */
export const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
varying vec3 vDir;
void main() {
	float e = vDir.y;
	vec3 sky = mix(uHorizon, uTop, smoothstep(0.0, 0.22, e));
	// A thin luminous mist hugging the skyline, like moonlit haze over a meadow.
	sky += uHorizon * 0.9 * exp(-pow((e - 0.012) * 38.0, 2.0));
	vec3 col = mix(uGround, sky, smoothstep(-0.05, 0.01, e));
	gl_FragColor = vec4(col, 1.0);
}
`;

export const STAR_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
attribute float aGlow;
varying float vGlow;
void main() {
	vec4 view = modelViewMatrix * vec4(position, 1.0);
	vGlow = aGlow * (0.75 + 0.25 * sin(uTime * 0.7 + aGlow * 40.0));
	gl_PointSize = (1.0 + aGlow * 2.2) * uPixelRatio;
	gl_Position = projectionMatrix * view;
}
`;

export const STAR_FRAGMENT = /* glsl */ `
varying float vGlow;
void main() {
	float r = length(gl_PointCoord - 0.5);
	float a = (1.0 - smoothstep(0.2, 0.5, r)) * vGlow;
	gl_FragColor = vec4(vec3(1.0), a);
}
`;
