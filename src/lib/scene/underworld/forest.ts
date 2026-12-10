import {
	InstancedMesh,
	Matrix4,
	Quaternion,
	Vector3,
	type BufferGeometry,
	type PerspectiveCamera
} from 'three';
import { displayColor } from '../color';
import { wallFootZ } from './layout';
import { valleyMaterial, type ValleyPart, type ValleyUniforms } from './materials';
import { groundAt, smooth01, waterSdf } from './terrain';
import { TREE_FRAGMENT_BODY, treeGeometry } from './trees';
import type { Billboard } from './water';
import { BOUNDARY, boundarySdf, GROVES, hash2, pathSdf, WORLD } from './world-map';

/**
 * The forest that closes the valley (Phase 3A): a dense band of dark cypress/pine silhouettes
 * outside the walkable outline plus a few small groves inside it. Never one giant InstancedMesh:
 * the map is cut into 20-unit chunks, each holding one InstancedMesh per tree variant and level
 * of detail, so frustum culling works per chunk and far chunks draw the low-poly variants
 * (fog swallows the rest). Same shading as the heart's trees (class plant), sway in the vertex
 * shader (uWind 0 freezes it). Placement is deterministic and pure (no three.js), so the nav grid
 * can stamp the grove trunks as obstacles.
 */

export interface TreeInstance {
	x: number;
	z: number;
	height: number;
	radius: number;
	variant: number;
}

const CHUNK = 20;
/** Chunks closer than this (camera to chunk centre, xz) draw the detailed variants. */
const NEAR = 34;

let groveCache: TreeInstance[] | null = null;

/** Grove trees inside the walkable area (also nav-grid obstacles). */
export function groveTrees(): TreeInstance[] {
	if (groveCache) return groveCache;
	const out: TreeInstance[] = [];
	GROVES.forEach((g, gi) => {
		for (let i = 0; i < g.count; i++) {
			const a = i * 2.39996 + gi;
			const r = g.r * Math.sqrt((i + 0.5) / g.count) * (0.85 + 0.3 * hash2(gi, i));
			const x = g.x + Math.cos(a) * r;
			const z = g.z + Math.sin(a) * r;
			if (pathSdf(x, z) < 1.1 || waterSdf(x, z) < 1.0) continue;
			out.push({
				x,
				z,
				height: 6 + 3.5 * hash2(i + 7, gi),
				radius: 0.45 + 0.2 * hash2(gi + 3, i),
				variant: Math.floor(hash2(i, gi + 11) * 3)
			});
		}
	});
	groveCache = out;
	return out;
}

/** The forest band outside the outline (heart walls and the landing frame stay clear). */
function bandTrees(lowTier: boolean): TreeInstance[] {
	const cell = lowTier ? 2.3 : 1.7;
	const out: TreeInstance[] = [];
	for (let z = WORLD.z0; z < WORLD.z1; z += cell) {
		for (let x = WORLD.x0; x < WORLD.x1; x += cell) {
			const px = x + hash2(x, z) * cell;
			const pz = z + hash2(z + 3.1, x) * cell;
			const b = boundarySdf(px, pz);
			if (b < 0.9 || b > 15) continue;
			// The rock wall and the heart (landing frame) keep their Phase 2.5 look.
			if (px > -14 && px < 16 && pz < wallFootZ(px) + 1.2) continue;
			if (Math.abs(px - 0.5) < 13.5 && pz < 6) continue;
			if (hash2(px * 1.7, pz) > 0.92 - 0.035 * (b - 1)) continue;
			if (waterSdf(px, pz) < 0.8) continue;
			const deep = smooth01((b - 1) / 8);
			out.push({
				x: px,
				z: pz,
				height: 5.5 + 3 * deep + 3 * hash2(pz, px * 0.7),
				radius: 0.45 + 0.28 * hash2(px + 9, pz),
				variant: Math.floor(hash2(pz * 0.37, px * 1.3) * 3)
			});
		}
	}
	return out;
}

/** Low drifting mist along the forest edge (billboards drawn by the water module). */
export function edgeMist(lowTier: boolean): Billboard[] {
	const colour = displayColor('#9fb3c6');
	const spacing = lowTier ? 8 : 5;
	const out: Billboard[] = [];
	let seed = 0;
	for (let i = 0; i < BOUNDARY.length; i++) {
		const [ax, az] = BOUNDARY[i];
		const [bx, bz] = BOUNDARY[(i + 1) % BOUNDARY.length];
		const len = Math.hypot(bx - ax, bz - az);
		for (let d = spacing / 2; d < len; d += spacing) {
			const t = d / len;
			const x = ax + (bx - ax) * t;
			const z = az + (bz - az) * t;
			// Push outward (toward the forest) along the outline's normal.
			const e = 0.5;
			const gx = boundarySdf(x + e, z) - boundarySdf(x - e, z);
			const gz = boundarySdf(x, z + e) - boundarySdf(x, z - e);
			const gl = Math.hypot(gx, gz) || 1;
			const out1 = 1 + 2.5 * hash2(i, d);
			const cx = x + (gx / gl) * out1;
			const cz = z + (gz / gl) * out1;
			if (Math.abs(cx - 0.5) < 14 && cz < 6) continue;
			seed++;
			out.push({
				centre: { x: cx, y: groundAt(cx, cz) + 0.5 + hash2(d, i) * 0.7, z: cz },
				size: 3 + 1.6 * hash2(seed, 3),
				colour,
				strength: 0.012 + 0.012 * hash2(seed, 5),
				seed: hash2(seed, 7),
				drift: 1
			});
		}
	}
	return out;
}

const FOREST_VERTEX = /* glsl */ `
attribute vec3 aColor;
attribute vec2 aSway;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
	vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
	vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
	float k = position.y * min(1.2, sc.y / 8.0);
	float w = k * k * uWind;
	float ph = aSway.y + instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
	float t = uTime;
	world.x += (sin(t * 0.8 + ph) * 0.7 + sin(t * 1.9 + ph * 1.7) * 0.3) * 0.14 * w;
	world.z += sin(t * 0.6 + ph * 0.6) * 0.06 * w;
	vWorld = world.xyz;
	// Non-uniform scale: inverse-scale the normal before the instance rotation.
	mat3 rot = mat3(instanceMatrix[0].xyz / sc.x, instanceMatrix[1].xyz / sc.y, instanceMatrix[2].xyz / sc.z);
	vNormal = normalize(mat3(modelMatrix) * rot * (normal / sc));
	vColor = aColor;
	vec4 view = viewMatrix * world;
	vDepth = -view.z;
	gl_Position = projectionMatrix * view;
}
`;

const FOREST_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vDepth;
void main() {
${TREE_FRAGMENT_BODY}
}
`;

/** Unit trees (height 1, radius 1, root at the origin) per variant and detail level. */
function unitTrees(lowTier: boolean) {
	const make = (variant: number, sides: number) =>
		treeGeometry(
			{ x: 0, z: 0, height: 1, radius: 1, variant, lean: 0 },
			variant * 5.1 + 2.3,
			lowTier,
			sides,
			0
		);
	const high = [0, 1, 2].map((v) => make(v, lowTier ? 5 : 7));
	const low = lowTier ? high : [0, 1, 2].map((v) => make(v, 4));
	return { high, low };
}

interface Chunk {
	cx: number;
	cz: number;
	high: InstancedMesh[];
	low: InstancedMesh[];
}

export function createForest(uniforms: ValleyUniforms, lowTier: boolean): ValleyPart {
	const material = valleyMaterial(uniforms, {
		vertexShader: FOREST_VERTEX,
		fragmentShader: FOREST_FRAGMENT
	});
	const { high, low } = unitTrees(lowTier);
	const geometries = new Set<BufferGeometry>([...high, ...low]);
	const buckets = new Map<string, TreeInstance[]>();
	for (const tree of [...bandTrees(lowTier), ...groveTrees()]) {
		const key = `${Math.floor(tree.x / CHUNK)},${Math.floor(tree.z / CHUNK)}`;
		let list = buckets.get(key);
		if (!list) buckets.set(key, (list = []));
		list.push(tree);
	}
	const m = new Matrix4();
	const q = new Quaternion();
	const up = new Vector3(0, 1, 0);
	const p = new Vector3();
	const s = new Vector3();
	const chunks: Chunk[] = [];
	const meshes: InstancedMesh[] = [];
	for (const [key, trees] of buckets) {
		const [ix, iz] = key.split(',').map(Number);
		const chunk: Chunk = { cx: (ix + 0.5) * CHUNK, cz: (iz + 0.5) * CHUNK, high: [], low: [] };
		for (let v = 0; v < 3; v++) {
			const own = trees.filter((t) => t.variant === v);
			if (!own.length) continue;
			for (const [level, source] of [
				['high', high[v]],
				['low', low[v]]
			] as const) {
				if (level === 'low' && lowTier) continue;
				const mesh = new InstancedMesh(source, material, own.length);
				own.forEach((t, i) => {
					q.setFromAxisAngle(up, hash2(t.x, t.z) * Math.PI * 2);
					p.set(t.x, groundAt(t.x, t.z) - 0.2, t.z);
					s.set(t.radius, t.height, t.radius);
					mesh.setMatrixAt(i, m.compose(p, q, s));
				});
				mesh.computeBoundingSphere();
				chunk[level].push(mesh);
				meshes.push(mesh);
			}
		}
		chunks.push(chunk);
	}
	return {
		meshes,
		beforeRender(_renderer, camera: PerspectiveCamera) {
			if (lowTier) return;
			const { x, z } = camera.position;
			for (const c of chunks) {
				const near = Math.hypot(c.cx - x, c.cz - z) < NEAR;
				for (const mesh of c.high) mesh.visible = near;
				for (const mesh of c.low) mesh.visible = !near;
			}
		},
		dispose() {
			// Unit geometries are shared by several chunk meshes: the valley disposes each mesh's
			// geometry once (Set), and disposing twice is harmless; the material likewise.
			for (const g of geometries) g.dispose();
			for (const mesh of meshes) mesh.dispose();
		}
	};
}
