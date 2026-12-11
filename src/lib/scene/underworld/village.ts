import { projects, type PortfolioProject } from '$lib/projects/data';
import { FIXED_STOPS, rotate, VILLAGE_PLOTS, type StopSpec, type VillagePlot } from './world-map';

/**
 * The project village (Phase 3B): `projects` from `data.ts` fill `VILLAGE_PLOTS` in order.
 * A published project gets a lit house with a lantern ring (its safe zone) and becomes a stop
 * (`target: 'demo'` when it has a demo); a coming-soon project or an empty plot gets a dim,
 * closed house (no light, no text). Adding a project is one `data.ts` entry; when the plots run
 * out, add a row to `VILLAGE_PLOTS` (the extra projects are left out with a dev warning).
 *
 * The only module of the valley that reads app data: `world-map.ts` stays free of it.
 */

export interface VillageHouse {
	plot: VillagePlot;
	project: PortfolioProject | null;
	/** Lit house (published project); its stop carries the lantern and safe zone. */
	stop: StopSpec | null;
}

function place(plot: VillagePlot, lx: number, lz: number): [number, number] {
	const [ox, oz] = rotate(lx, lz, plot.angle);
	return [plot.x + ox, plot.z + oz];
}

function build(): VillageHouse[] {
	if (projects.length > VILLAGE_PLOTS.length && import.meta.env.DEV) {
		console.warn(
			`[underworld] ${projects.length} projects but ${VILLAGE_PLOTS.length} village plots: add plots to VILLAGE_PLOTS`
		);
	}
	let lit = 0;
	return VILLAGE_PLOTS.map((plot, i) => {
		const project = projects[i] ?? null;
		if (!project || project.status !== 'published') return { plot, project, stop: null };
		const [lx, lz] = place(plot, plot.lantern.x, plot.lantern.z);
		const stop: StopSpec = {
			id: project.id,
			kind: 'house',
			order: 3 + lit++ / 100,
			x: plot.x,
			z: plot.z,
			angle: plot.angle,
			door: place(plot, plot.door[0], plot.door[1]),
			lantern: { x: lx, z: lz, height: plot.lantern.height },
			safeZone: { center: [lx, lz], radius: plot.radius },
			interact: { point: place(plot, plot.door[0], plot.door[1] + 0.55), radius: 1.3 },
			target: project.demoUrl ? 'demo' : 'none',
			projectId: project.id
		};
		return { plot, project, stop };
	});
}

export const VILLAGE: readonly VillageHouse[] = build();

/** Every stop (fixed + lit village houses), in discovery order. */
export const STOPS: readonly StopSpec[] = [
	...FIXED_STOPS,
	...VILLAGE.flatMap((house) => (house.stop ? [house.stop] : []))
].sort((a, b) => a.order - b.order);
