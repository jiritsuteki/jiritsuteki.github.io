import { FALL, WATER_LOBES, WATER_Y } from './layout';
import { heightAt } from './terrain';
import { DIM_HOUSES, STOPS, type StopSpec } from './world-map';

/**
 * Stop anchors in the valley: ids and world positions only. Phase 4 binds these ids to the
 * entries in `data.ts` / `experiences.ts`; no labels or content live here on purpose.
 * Phase 3A: the lit stops come from `world-map.ts` (with their safe zone and target), plus the
 * dim houses, the fall at its foot and the pool at the centre of the main water lobe.
 */

export interface Landmark {
	id: string;
	position: readonly [x: number, y: number, z: number];
	stop?: Pick<StopSpec, 'kind' | 'safeZone' | 'target' | 'door'>;
}

const at = (x: number, z: number, lift = 0) => [x, heightAt(x, z) + lift, z] as const;
const main = WATER_LOBES[0];

export const LANDMARKS: readonly Landmark[] = [
	...STOPS.map((s) => ({
		id: s.id,
		position: at(s.x, s.z),
		stop: { kind: s.kind, safeZone: s.safeZone, target: s.target, door: s.door }
	})),
	...DIM_HOUSES.map((h) => ({ id: h.id, position: at(h.x, h.z) })),
	{ id: 'waterfall', position: [FALL.x, WATER_Y + 1.5, FALL.footZ] },
	{ id: 'pool', position: [main.x, WATER_Y, main.z] }
];
