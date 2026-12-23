import { expect, test, type Page } from '@playwright/test';

type ResourceKind = 'Program' | 'Shader' | 'Texture' | 'Framebuffer' | 'VertexArray' | 'Buffer';
type ResourceCounts = Record<ResourceKind, number>;
type ContextProbe = {
	/** Which canvas the context draws to: the Projects Grid Scan or the home three.js scene. */
	owner: 'grid' | 'home' | 'other';
	created: ResourceCounts;
	deleted: ResourceCounts;
	/** Still holding GPU memory: neither deleted nor freed by a forced context loss. */
	alive: ResourceCounts;
	/** Undeleted objects at the moment WEBGL_lose_context.loseContext() freed them, if called. */
	lostWith: ResourceCounts | null;
	draws: number;
	pingFrames: number;
};
type RendererProbe = { contexts: ContextProbe[] };

declare global {
	interface Window {
		__rendererProbe: RendererProbe;
	}
}

/** Observe actual browser GL calls; no production hooks or mocked renderer. */
async function instrumentRenderer(page: Page) {
	await page.addInitScript(() => {
		const counts = (): ResourceCounts => ({
			Program: 0,
			Shader: 0,
			Texture: 0,
			Framebuffer: 0,
			VertexArray: 0,
			Buffer: 0
		});
		window.__rendererProbe = { contexts: [] };
		const records = new WeakMap<WebGL2RenderingContext, ContextProbe>();
		const resources = new WeakMap<WebGL2RenderingContext, Record<ResourceKind, Set<object>>>();
		const uniforms = new WeakMap<WebGLUniformLocation, string>();
		const prototype = WebGL2RenderingContext.prototype as unknown as Record<
			string,
			(this: WebGL2RenderingContext, ...args: unknown[]) => unknown
		>;

		function record(context: WebGL2RenderingContext) {
			let probe = records.get(context);
			if (!probe) {
				const canvas = context.canvas;
				const owner =
					canvas instanceof HTMLCanvasElement && canvas.closest('.home-scene')
						? 'home'
						: canvas instanceof HTMLCanvasElement && canvas.closest('.grid-scan')
							? 'grid'
							: 'other';
				probe = {
					owner,
					created: counts(),
					deleted: counts(),
					alive: counts(),
					lostWith: null,
					draws: 0,
					pingFrames: 0
				};
				records.set(context, probe);
				resources.set(context, {
					Program: new Set(),
					Shader: new Set(),
					Texture: new Set(),
					Framebuffer: new Set(),
					VertexArray: new Set(),
					Buffer: new Set()
				});
				window.__rendererProbe.contexts.push(probe);
			}
			return probe;
		}

		const kinds = ['Program', 'Shader', 'Texture', 'Framebuffer', 'VertexArray', 'Buffer'] as const;
		for (const kind of kinds) {
			const create = prototype[`create${kind}`];
			const remove = prototype[`delete${kind}`];
			prototype[`create${kind}`] = function (...args) {
				const resource = Reflect.apply(create, this, args) as object | null;
				if (resource) {
					const probe = record(this);
					resources.get(this)![kind].add(resource);
					probe.created[kind]++;
					probe.alive[kind]++;
				}
				return resource;
			};
			prototype[`delete${kind}`] = function (...args) {
				const resource = args[0] as object | null;
				const probe = record(this);
				if (resource && resources.get(this)![kind].delete(resource)) {
					probe.deleted[kind]++;
					probe.alive[kind]--;
				}
				return Reflect.apply(remove, this, args);
			};
		}

		// A forced context loss frees every object the context still holds (three.js keeps a few
		// internal textures and framebuffers that renderer.dispose() never deletes).
		// The extension interface is not exposed globally, so wrap each returned instance once.
		const wrapped = new WeakSet<object>();
		const getExtension = prototype.getExtension;
		prototype.getExtension = function (...args) {
			const extension = Reflect.apply(getExtension, this, args) as WEBGL_lose_context | null;
			if (extension && args[0] === 'WEBGL_lose_context' && !wrapped.has(extension)) {
				wrapped.add(extension);
				const loseContext = extension.loseContext;
				extension.loseContext = () => {
					if (!this.isContextLost()) {
						const probe = record(this);
						probe.lostWith = { ...probe.alive };
						probe.alive = counts();
						for (const set of Object.values(resources.get(this)!)) set.clear();
					}
					return Reflect.apply(loseContext, extension, []);
				};
			}
			return extension;
		};

		// The Grid Scan only uses drawArrays; three.js also issues indexed and instanced draws.
		for (const name of [
			'drawArrays',
			'drawElements',
			'drawArraysInstanced',
			'drawElementsInstanced'
		]) {
			const draw = prototype[name];
			prototype[name] = function (...args) {
				record(this).draws++;
				return Reflect.apply(draw, this, args);
			};
		}
		const getLocation = prototype.getUniformLocation;
		prototype.getUniformLocation = function (...args) {
			const location = Reflect.apply(getLocation, this, args) as WebGLUniformLocation | null;
			if (location) uniforms.set(location, String(args[1]));
			return location;
		};
		const setUniform = prototype.uniform1fv;
		prototype.uniform1fv = function (...args) {
			const location = args[0] as WebGLUniformLocation | null;
			if (location && uniforms.get(location) === 'uPingAlpha') {
				const values = Array.from(args[1] as ArrayLike<number>);
				if (values.some((value) => value > 0)) record(this).pingFrames++;
			}
			return Reflect.apply(setUniform, this, args);
		};
	});
}

const snapshot = (page: Page) => page.evaluate(() => window.__rendererProbe.contexts);
/** Contexts of one canvas, in creation order (each route visit creates a fresh one). */
const owned = async (page: Page, owner: ContextProbe['owner']) =>
	(await snapshot(page)).filter((probe) => probe.owner === owner);
const released = [0, 0, 0, 0, 0, 0];

test('route exit releases every GL resource and stops drawing before a clean reentry', async ({
	page
}) => {
	await instrumentRenderer(page);
	await page.goto('/projects/');
	await expect(page.locator('[data-grid-status]')).toHaveAttribute('data-grid-status', 'ready');
	await expect.poll(async () => (await owned(page, 'grid'))[0]?.draws ?? 0).toBeGreaterThan(0);
	const first = (await owned(page, 'grid'))[0];
	expect(first.alive.Program).toBeGreaterThan(0);
	expect(first.alive.Texture).toBeGreaterThan(0);
	expect(first.alive.Framebuffer).toBeGreaterThan(0);
	expect(first.alive.VertexArray).toBeGreaterThan(0);
	// Shader objects can already be deleted after linking; they must not leak either.
	expect(first.created.Shader).toBeGreaterThan(0);

	await page.getByRole('link', { name: 'Home', exact: true }).click();
	await expect(page.locator('.grid-scan canvas')).toHaveCount(0);
	await expect
		.poll(async () => Object.values((await owned(page, 'grid'))[0].alive))
		.toEqual(released);
	const stopped = (await owned(page, 'grid'))[0];
	expect(stopped.deleted).toEqual(stopped.created);
	await page.waitForTimeout(400);
	expect((await owned(page, 'grid'))[0].draws).toBe(stopped.draws);

	// Home draws its own three.js scene in a separate context.
	await expect(page.locator('[data-home-ready]')).toHaveAttribute('data-home-ready', 'true');
	await expect(page.locator('.home-scene')).toHaveAttribute('data-scene-status', 'ready');
	await expect.poll(async () => (await owned(page, 'home'))[0]?.draws ?? 0).toBeGreaterThan(0);
	const scene = (await owned(page, 'home'))[0];
	expect(scene.alive.Program).toBeGreaterThan(0);
	expect(scene.alive.Buffer).toBeGreaterThan(0);

	const projectsLink = page.getByRole('link', { name: 'Projects', exact: true });
	await expect(projectsLink).toHaveAttribute('data-projects-ready', 'true');
	await projectsLink.click();
	await expect(page.locator('[data-grid-status]')).toHaveAttribute('data-grid-status', 'ready');
	await expect.poll(async () => (await owned(page, 'grid')).length).toBe(2);
	await expect.poll(async () => (await owned(page, 'grid'))[1].draws).toBeGreaterThan(0);
	// Leaving home disposes the whole scene: zero leaked GL resources and no further draws.
	await expect
		.poll(async () => Object.values((await owned(page, 'home'))[0].alive))
		.toEqual(released);
	const left = (await owned(page, 'home'))[0];
	// The scene deletes its own programs, shaders, vertex arrays and buffers explicitly, then
	// forceContextLoss() frees the rest (three.js internals only: empty and scratch targets).
	expect(left.lostWith).not.toBeNull();
	for (const kind of ['Program', 'Shader', 'VertexArray', 'Buffer'] as const) {
		expect(left.deleted[kind], kind).toBe(left.created[kind]);
		expect(left.lostWith![kind], kind).toBe(0);
	}
	await page.waitForTimeout(400);
	expect((await owned(page, 'home'))[0].draws).toBe(left.draws);
	const reentered = await owned(page, 'grid');
	expect(reentered[0].draws).toBe(stopped.draws);
	expect(reentered[1].alive.Texture).toBeGreaterThan(0);
	await expect(page.locator('.grid-scan canvas')).toHaveCount(1);
	await expect(page.locator('.home-scene canvas')).toHaveCount(0);

	await page.getByRole('link', { name: 'Home', exact: true }).click();
	await expect(page.locator('.grid-scan canvas')).toHaveCount(0);
	await expect
		.poll(async () =>
			(await owned(page, 'grid')).every((probe) =>
				Object.values(probe.alive).every((count) => count === 0)
			)
		)
		.toBe(true);
	for (const probe of await owned(page, 'grid')) expect(probe.deleted).toEqual(probe.created);
	// The wave draws its figure in a context of its own; it must go with the scene.
	for (const probe of (await owned(page, 'other')).filter((entry) => entry.lostWith))
		expect(Object.values(probe.alive)).toEqual(released);
	expect((await owned(page, 'other')).filter((entry) => !entry.lostWith).length).toBeLessThan(2);
});

test('Slat Graph opens its local demo without a ping; blank tunnel activation reaches the ping shader', async ({
	page
}) => {
	await instrumentRenderer(page);
	await page.goto('/projects/');
	await expect(page.locator('[data-grid-status]')).toHaveAttribute('data-grid-status', 'ready');
	const card = page.getByRole('link', { name: 'Open Slat Graph in a new tab' });
	await expect(card).toHaveAttribute('target', '_blank');
	const opened = page.waitForEvent('popup');
	await card.click();
	const popup = await opened;
	await expect(popup).toHaveURL(new URL('/demos/slat-graph/index.html', page.url()).href);
	await expect(popup).toHaveTitle('Slat Graph');
	await expect(popup.getByRole('heading', { name: 'Contributions in motion.' })).toBeVisible();
	await page.waitForTimeout(250);
	expect((await owned(page, 'grid'))[0].pingFrames).toBe(0);
	await expect(page.getByRole('dialog')).not.toBeVisible();
	await popup.close();
	await page.bringToFront();
	const size = page.viewportSize()!;
	await page.mouse.click(70, size.height / 2);
	await expect.poll(async () => (await owned(page, 'grid'))[0].pingFrames).toBeGreaterThan(0);
});

test('reduced motion leaves the GPU idle after the initial static frame', async ({ page }) => {
	await instrumentRenderer(page);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/projects/');
	await expect(page.locator('[data-grid-status]')).toHaveAttribute('data-grid-status', 'ready');
	await expect.poll(async () => (await owned(page, 'grid'))[0]?.draws ?? 0).toBeGreaterThan(0);
	// Let initial ResizeObserver and IntersectionObserver notifications settle.
	await page.waitForTimeout(300);
	const draws = (await owned(page, 'grid'))[0].draws;
	await page.mouse.move(70, 300);
	await page.mouse.click(70, 300);
	await page.waitForTimeout(600);
	expect((await owned(page, 'grid'))[0].draws).toBe(draws);
	expect((await owned(page, 'grid'))[0].pingFrames).toBe(0);
});
