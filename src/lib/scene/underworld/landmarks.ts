import { heightAt, VALLEY } from './terrain';

/**
 * Stop anchors in the valley: ids and world positions only. Phase 4 binds these ids to the
 * entries in `data.ts` / `experiences.ts`; no labels or content live here on purpose.
 */

export interface Landmark {
	id: 'hut-a' | 'hut-b' | 'waterfall' | 'pool';
	position: readonly [x: number, y: number, z: number];
}

const at = (x: number, z: number, lift = 0) => [x, heightAt(x, z) + lift, z] as const;

export const LANDMARKS: readonly Landmark[] = [
	{ id: 'hut-a', position: at(VALLEY.huts[0].x, VALLEY.huts[0].z) },
	{ id: 'hut-b', position: at(VALLEY.huts[1].x, VALLEY.huts[1].z) },
	{ id: 'waterfall', position: at(VALLEY.fall.x, VALLEY.fall.footZ, 1.5) },
	{ id: 'pool', position: [VALLEY.pool.x, VALLEY.pool.y, VALLEY.pool.z] }
];
