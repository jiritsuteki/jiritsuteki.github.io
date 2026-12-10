import { FALL, HUTS, WATER_LOBES, WATER_Y } from './layout';
import { heightAt } from './terrain';

/**
 * Stop anchors in the valley: ids and world positions only. Phase 4 binds these ids to the
 * entries in `data.ts` / `experiences.ts`; no labels or content live here on purpose.
 * Positions follow `layout.ts` (Phase 2.5): huts at their door step, the fall at its foot, the
 * pool at the centre of the main water lobe on the surface.
 */

export interface Landmark {
	id: 'hut-a' | 'hut-b' | 'waterfall' | 'pool';
	position: readonly [x: number, y: number, z: number];
}

const at = (x: number, z: number, lift = 0) => [x, heightAt(x, z) + lift, z] as const;
const main = WATER_LOBES[0];

export const LANDMARKS: readonly Landmark[] = [
	{ id: 'hut-a', position: at(HUTS[0].x, HUTS[0].z) },
	{ id: 'hut-b', position: at(HUTS[1].x, HUTS[1].z) },
	{ id: 'waterfall', position: [FALL.x, WATER_Y + 1.5, FALL.footZ] },
	{ id: 'pool', position: [main.x, WATER_Y, main.z] }
];
