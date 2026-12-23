import { expect, type Page } from '@playwright/test';

export const INTRO_KEY = 'ozerk.home-intro.v3';

export type ResourceKind =
	'Buffer' | 'Program' | 'Shader' | 'Texture' | 'Framebuffer' | 'VertexArray';
export type ResourceCounts = Record<ResourceKind, number>;
export type SceneContextProbe = {
	home: boolean;
	created: ResourceCounts;
	deleted: ResourceCounts;
	alive: ResourceCounts;
	/** Still alive and made by three.js while constructing WebGLRenderer, before any scene object. */
	internal: ResourceCounts;
	draws: number;
	instanced: number;
	/** Fullscreen post triangles: drawArrays(TRIANGLES, 0, 3) into the default framebuffer. */
	post: number;
	lost: boolean;
};
export type SurfaceProbe = { contexts: SceneContextProbe[]; gl: number };

declare global {
	interface Window {
		__surfaceProbe: SurfaceProbe;
	}
}

export async function skipIntro(page: Page) {
	await page.addInitScript((key) => window.sessionStorage.setItem(key, '1'), INTRO_KEY);
}

/** Observe actual browser GL calls per context; no production hooks or mocked renderer. */
export async function instrumentScene(page: Page) {
	await page.addInitScript(() => {
		const kinds = ['Buffer', 'Program', 'Shader', 'Texture', 'Framebuffer', 'VertexArray'] as const;
		const counts = () =>
			Object.fromEntries(kinds.map((kind) => [kind, 0])) as Record<(typeof kinds)[number], number>;
		window.__surfaceProbe = { contexts: [], gl: 0 };
		const records = new WeakMap<WebGL2RenderingContext, SceneContextProbe>();
		const resources = new WeakMap<WebGL2RenderingContext, Map<string, Set<object>>>();
		const internal = new WeakSet<object>();
		const content = new WeakSet<WebGL2RenderingContext>();
		const prototype = WebGL2RenderingContext.prototype as unknown as Record<
			string,
			(this: WebGL2RenderingContext, ...args: unknown[]) => unknown
		>;

		function record(context: WebGL2RenderingContext) {
			let probe = records.get(context);
			if (!probe) {
				const canvas = context.canvas;
				probe = {
					home: canvas instanceof HTMLCanvasElement && canvas.closest('.home-scene') !== null,
					created: counts(),
					deleted: counts(),
					alive: counts(),
					internal: counts(),
					draws: 0,
					instanced: 0,
					post: 0,
					lost: false
				};
				Object.defineProperty(probe, 'context', { value: context, enumerable: false });
				records.set(context, probe);
				resources.set(context, new Map(kinds.map((kind) => [kind, new Set<object>()])));
				window.__surfaceProbe.contexts.push(probe);
			}
			return probe;
		}

		for (const kind of kinds) {
			const create = prototype[`create${kind}`];
			const remove = prototype[`delete${kind}`];
			prototype[`create${kind}`] = function (...args) {
				const resource = Reflect.apply(create, this, args) as object | null;
				if (resource) {
					const probe = record(this);
					resources.get(this)!.get(kind)!.add(resource);
					probe.created[kind]++;
					// Scene content starts with its first buffer or shader; before that, three.js
					// allocates its own scratch framebuffers and empty binding textures.
					if (kind === 'Buffer' || kind === 'Shader') content.add(this);
					if (content.has(this)) probe.alive[kind]++;
					else {
						internal.add(resource);
						probe.internal[kind]++;
					}
				}
				return resource;
			};
			prototype[`delete${kind}`] = function (...args) {
				const resource = args[0] as object | null;
				const probe = record(this);
				if (resource && resources.get(this)!.get(kind)!.delete(resource)) {
					probe.deleted[kind]++;
					if (internal.has(resource)) probe.internal[kind]--;
					else probe.alive[kind]--;
				}
				return Reflect.apply(remove, this, args);
			};
		}
		for (const name of ['drawArrays', 'drawElements']) {
			const original = prototype[name];
			prototype[name] = function (...args) {
				const entry = record(this);
				entry.draws++;
				// The ASCII pass: one non-indexed triangle straight to the canvas.
				if (
					name === 'drawArrays' &&
					args[0] === this.TRIANGLES &&
					args[1] === 0 &&
					args[2] === 3 &&
					this.getParameter(this.FRAMEBUFFER_BINDING) === null
				)
					entry.post++;
				return Reflect.apply(original, this, args);
			};
		}
		for (const name of ['drawArraysInstanced', 'drawElementsInstanced']) {
			const original = prototype[name];
			prototype[name] = function (...args) {
				record(this).instanced++;
				return Reflect.apply(original, this, args);
			};
		}
		const getContext = HTMLCanvasElement.prototype.getContext;
		const seen = new WeakSet<object>();
		HTMLCanvasElement.prototype.getContext = function (
			this: HTMLCanvasElement,
			...args: unknown[]
		) {
			const context = Reflect.apply(getContext, this, args) as object | null;
			if (
				context &&
				!seen.has(context) &&
				(context instanceof WebGL2RenderingContext || context instanceof WebGLRenderingContext)
			) {
				seen.add(context);
				window.__surfaceProbe.gl++;
			}
			return context;
		} as typeof getContext;
	});
}

export const probe = (page: Page) =>
	page.evaluate(() => {
		const { contexts, gl } = window.__surfaceProbe;
		return {
			gl,
			contexts: contexts.map((entry) => {
				const { context } = entry as unknown as { context: WebGL2RenderingContext };
				return { ...entry, lost: context.isContextLost() };
			})
		};
	});
export const homeContext = async (page: Page) =>
	(await probe(page)).contexts.find((entry) => entry.home)!;

/** The first Underworld (valley, horse); the site itself now leads to the wave. */
export const VALLEY = '/?world=valley';
export const scene = (page: Page) => page.locator('.home-scene');
export const diveButton = (page: Page) =>
	page.getByRole('button', { name: 'Dive into the portfolio' });
export const returnButton = (page: Page) =>
	page.getByRole('button', { name: 'Return to the Surface' });

export async function openHome(page: Page, status: 'ready' | 'fallback' = 'ready', path = '/') {
	await page.goto(path);
	await expect(page.locator('[data-home-ready]')).toHaveAttribute('data-home-ready', 'true');
	await expect(scene(page)).toHaveAttribute('data-scene-status', status);
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'surface');
}

/** Resolves on the very frame the layer flips (raf polling), not on an expect retry interval. */
export async function waitLayer(page: Page, layer: string) {
	await page.waitForFunction(
		(want) => document.querySelector('.home-scene')?.getAttribute('data-scene-layer') === want,
		layer
	);
}

/** Make WebGL unavailable (every context request returns null). */
export async function disableWebGL(page: Page) {
	await page.addInitScript(() => {
		const getContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function (
			this: HTMLCanvasElement,
			...args: unknown[]
		) {
			if (['webgl2', 'webgl', 'experimental-webgl'].includes(String(args[0]))) return null;
			return Reflect.apply(getContext, this, args);
		} as typeof getContext;
	});
}

export const panel = (page: Page) => page.locator('main.home-main');
export const panelToggle = (page: Page) => page.locator('#home-panel-toggle');

/** Dives from the Surface and opens the profile panel (closed by default on first arrival). */
export async function diveAndOpenPanel(page: Page, gesture: 'click' | 'tap' = 'click') {
	const button = diveButton(page);
	await (gesture === 'tap' ? button.tap() : button.click());
	await expect(panel(page)).toHaveAttribute('data-home-layer', 'underworld');
	const toggle = panelToggle(page);
	await (gesture === 'tap' ? toggle.tap() : toggle.click());
	await expect(panel(page)).toHaveAttribute('data-panel', 'open');
	// Let the slide finish: boxes and clicks below assume the settled drawer.
	await expect(panel(page)).toHaveCSS('transform', 'none');
}
