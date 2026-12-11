import { CROSSINGS, PATHS, polyline, segment, type Point, type StopSpec } from './world-map';

/**
 * Path graph (Phase 3B): plain data + pure maths, no three.js. Built once from the `PATHS`
 * polylines (and the stepping-stone `CROSSINGS`): every vertex is a node, a polyline end that
 * comes close to another polyline joins it (splitting that segment), so forks and loops stay as
 * they are. Signs, waystones and the guiding wisps use the shortest route on it, never the
 * straight line (which could point into the forest on the branching paths).
 */

interface Graph {
	nodes: Point[];
	edges: [number, number][];
	adj: { to: number; w: number }[][];
}

/** A polyline end this close to another polyline joins it. */
const JOIN = 2.6;
/** A join this close to an existing vertex reuses it. */
const SNAP = 0.45;

let cache: Graph | null = null;

function build(): Graph {
	const lines = [...PATHS, ...CROSSINGS];
	const nodes: Point[] = [];
	const order: number[][] = lines.map((line) => line.map((p) => nodes.push(p) - 1));
	/** Split points per line: (segment, t, node). */
	const splits: { line: number; seg: number; t: number; node: number }[] = [];
	const links: [number, number][] = [];
	lines.forEach((line, li) => {
		for (const end of [0, line.length - 1]) {
			const [x, z] = line[end];
			let best = { d: JOIN, line: -1, seg: 0, t: 0 };
			lines.forEach((other, lj) => {
				if (lj === li) return;
				for (let k = 1; k < other.length; k++) {
					const [ax, az] = other[k - 1];
					const [bx, bz] = other[k];
					const s = segment(x, z, ax, az, bx, bz);
					if (s.d < best.d) best = { d: s.d, line: lj, seg: k - 1, t: s.t };
				}
			});
			if (best.line < 0) continue;
			const other = lines[best.line];
			const [ax, az] = other[best.seg];
			const [bx, bz] = other[best.seg + 1];
			const len = Math.hypot(bx - ax, bz - az);
			let node: number;
			if (best.t * len < SNAP) node = order[best.line][best.seg];
			else if ((1 - best.t) * len < SNAP) node = order[best.line][best.seg + 1];
			else {
				node = nodes.push([ax + (bx - ax) * best.t, az + (bz - az) * best.t]) - 1;
				splits.push({ line: best.line, seg: best.seg, t: best.t, node });
			}
			links.push([order[li][end], node]);
		}
	});
	// Insert the split nodes into their polylines (by segment, then along it).
	const chains = order.map((ids, li) => {
		const own = splits.filter((s) => s.line === li).sort((a, b) => a.seg - b.seg || a.t - b.t);
		const out: number[] = [];
		ids.forEach((id, k) => {
			out.push(id);
			for (const s of own) if (s.seg === k) out.push(s.node);
		});
		return out;
	});
	const edges: [number, number][] = [];
	for (const chain of chains)
		for (let k = 1; k < chain.length; k++) edges.push([chain[k - 1], chain[k]]);
	for (const [a, b] of links) if (a !== b) edges.push([a, b]);
	const adj: Graph['adj'] = nodes.map(() => []);
	for (const [a, b] of edges) {
		const w = Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1]);
		adj[a].push({ to: b, w });
		adj[b].push({ to: a, w });
	}
	return { nodes, edges, adj };
}

const graph = () => (cache ??= build());

/** Closest point on the graph: the edge it lies on and the point itself. */
function project(g: Graph, [x, z]: Point) {
	let best = { d: Infinity, edge: 0, point: [x, z] as Point };
	g.edges.forEach(([a, b], i) => {
		const [ax, az] = g.nodes[a];
		const [bx, bz] = g.nodes[b];
		const s = segment(x, z, ax, az, bx, bz);
		if (s.d < best.d)
			best = { d: s.d, edge: i, point: [ax + (bx - ax) * s.t, az + (bz - az) * s.t] };
	});
	return best;
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Shortest route along the paths from `from` to `to` (both projected onto the graph). */
export function route(from: Point, to: Point): Point[] {
	const g = graph();
	const s = project(g, from);
	const e = project(g, to);
	if (s.edge === e.edge) return [s.point, e.point];
	const n = g.nodes.length;
	const cost = new Array<number>(n).fill(Infinity);
	const prev = new Array<number>(n).fill(-1);
	const done = new Array<boolean>(n).fill(false);
	for (const id of g.edges[s.edge]) cost[id] = dist(s.point, g.nodes[id]);
	for (;;) {
		let u = -1;
		for (let i = 0; i < n; i++)
			if (!done[i] && cost[i] < Infinity && (u < 0 || cost[i] < cost[u])) u = i;
		if (u < 0) break;
		done[u] = true;
		for (const { to: v, w } of g.adj[u]) {
			if (cost[u] + w < cost[v]) {
				cost[v] = cost[u] + w;
				prev[v] = u;
			}
		}
	}
	const [c, d] = g.edges[e.edge];
	const end = cost[c] + dist(g.nodes[c], e.point) <= cost[d] + dist(g.nodes[d], e.point) ? c : d;
	if (cost[end] === Infinity) return [s.point, e.point];
	const ids: number[] = [];
	for (let id = end; id >= 0; id = prev[id]) ids.push(id);
	return [s.point, ...ids.reverse().map((id) => g.nodes[id]), e.point];
}

/** Length of a route. */
export function routeLength(points: readonly Point[]) {
	let total = 0;
	for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
	return total;
}

/** The point `distance` along a route (clamped to its ends). */
export function pointAlong(points: readonly Point[], distance: number): Point {
	let left = Math.max(0, distance);
	for (let i = 1; i < points.length; i++) {
		const len = dist(points[i - 1], points[i]);
		if (left <= len && len > 0) {
			const t = left / len;
			const [ax, az] = points[i - 1];
			const [bx, bz] = points[i];
			return [ax + (bx - ax) * t, az + (bz - az) * t];
		}
		left -= len;
	}
	return points[points.length - 1];
}

/**
 * Heading (three's rotation.y convention: atan2(dx, dz)) of the first stretch of the shortest
 * route from `from` toward `to`: what a sign arm or waystone points along.
 */
export function routeHeading(from: Point, to: Point) {
	const points = route(from, to);
	const length = routeLength(points);
	const [ax, az] = points[0];
	const [bx, bz] = length > 0.3 ? pointAlong(points, Math.min(2.5, length)) : to;
	return Math.atan2(bx - ax, bz - az);
}

export interface Leg {
	from: StopSpec;
	to: StopSpec;
	points: Point[];
	length: number;
}

/**
 * The discovery flow: the shortest route between each pair of consecutive stops (by `order`).
 * Not a corridor: only what the signs and the guiding wisps follow.
 */
export function discoveryLegs(stops: readonly StopSpec[]): Leg[] {
	const sorted = [...stops].sort((a, b) => a.order - b.order);
	const legs: Leg[] = [];
	for (let i = 1; i < sorted.length; i++) {
		const points = route(sorted[i - 1].interact.point, sorted[i].interact.point);
		legs.push({ from: sorted[i - 1], to: sorted[i], points, length: routeLength(points) });
	}
	return legs;
}

/** The stop a marker at (x, z) should point to: the end of the leg passing closest to it. */
export function nextStopNear(x: number, z: number, legs: readonly Leg[]) {
	let best: Leg | null = null;
	let bestD = Infinity;
	for (const leg of legs) {
		if (leg.points.length < 2) continue;
		const { d } = polyline(leg.points, x, z);
		if (d < bestD) {
			bestD = d;
			best = leg;
		}
	}
	return best?.to ?? null;
}
