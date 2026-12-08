import { expect, test, type Page } from '@playwright/test';

/** Mirrors LAYER_TIMING.cooldown (600 ms) with a margin for the dev server. */
const COOLDOWN = 700;
const INTRO_KEY = 'ozerk.home-intro.v3';

type ResourceKind = 'Buffer' | 'Program' | 'Shader' | 'Texture' | 'Framebuffer' | 'VertexArray';
type ResourceCounts = Record<ResourceKind, number>;
type SceneContextProbe = {
	home: boolean;
	created: ResourceCounts;
	deleted: ResourceCounts;
	alive: ResourceCounts;
	/** Still alive and made by three.js while constructing WebGLRenderer, before any scene object. */
	internal: ResourceCounts;
	draws: number;
	instanced: number;
	lost: boolean;
};
type SurfaceProbe = { contexts: SceneContextProbe[]; gl: number };
type SceneAudioSource = { kind: string; stops: number; endedAt: number | null; end(): void };
type SceneAudioProbe = { sources: SceneAudioSource[] };

declare global {
	interface Window {
		__surfaceProbe: SurfaceProbe;
		__sceneLayers: string[];
		__sceneAudio: SceneAudioProbe;
	}
}

async function skipIntro(page: Page) {
	await page.addInitScript((key) => window.sessionStorage.setItem(key, '1'), INTRO_KEY);
}

/** Observe actual browser GL calls per context; no production hooks or mocked renderer. */
async function instrumentScene(page: Page) {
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
				record(this).draws++;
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

const probe = (page: Page) =>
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
const homeContext = async (page: Page) => (await probe(page)).contexts.find((entry) => entry.home)!;

const scene = (page: Page) => page.locator('.home-scene');
const diveButton = (page: Page) => page.getByRole('button', { name: 'Dive into the portfolio' });
const returnButton = (page: Page) => page.getByRole('button', { name: 'Return to the Surface' });

async function openHome(page: Page, status: 'ready' | 'fallback' = 'ready') {
	await page.goto('/');
	await expect(page.locator('[data-home-ready]')).toHaveAttribute('data-home-ready', 'true');
	await expect(scene(page)).toHaveAttribute('data-scene-status', status);
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'surface');
}

/** Resolves on the very frame the layer flips (raf polling), not on an expect retry interval. */
async function waitLayer(page: Page, layer: string) {
	await page.waitForFunction(
		(want) => document.querySelector('.home-scene')?.getAttribute('data-scene-layer') === want,
		layer
	);
}

async function expectUnderworld(page: Page) {
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
	const main = page.locator('main.home-main');
	await expect(main).toHaveAttribute('data-home-layer', 'underworld');
	await expect(main).not.toHaveAttribute('inert');
	await expect(page.locator('#home-name')).toBeVisible();
	await expect(page.locator('html')).not.toHaveAttribute('data-scene-lock');
	await expect(page.locator('#surface-title')).toBeHidden();
	await expect(returnButton(page)).toBeVisible();
}

async function expectSurface(page: Page) {
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'surface');
	const main = page.locator('main.home-main');
	await expect(main).toHaveAttribute('data-home-layer', 'surface');
	await expect(main).toHaveAttribute('inert');
	await expect(main).toBeHidden();
	await expect(page.locator('#surface-title')).toBeVisible();
	await expect(page.locator('#surface-title')).toHaveText('Ozerk');
	await expect(page.locator('html')).toHaveAttribute('data-scene-lock');
	await expect(returnButton(page)).toBeHidden();
}

/** Lands in the Underworld and waits out the post-transition cooldown. */
async function landed(page: Page) {
	await expectUnderworld(page);
	await page.waitForTimeout(COOLDOWN);
}

async function surfaced(page: Page) {
	await expectSurface(page);
	await page.waitForTimeout(COOLDOWN);
}

async function centerMouse(page: Page) {
	const size = page.viewportSize()!;
	await page.mouse.move(size.width / 2, size.height / 2);
}

const historyLength = (page: Page) => page.evaluate(() => history.length);
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

async function recordLayers(page: Page) {
	await page.evaluate(() => {
		const element = document.querySelector('.home-scene')!;
		window.__sceneLayers = [];
		new MutationObserver(() =>
			window.__sceneLayers.push(element.getAttribute('data-scene-layer') ?? '')
		).observe(element, { attributes: true, attributeFilter: ['data-scene-layer'] });
	});
}

test.describe('dive', () => {
	test.beforeEach(async ({ page }) => {
		await skipIntro(page);
		await openHome(page);
		await expectSurface(page);
	});

	test('the Dive button reaches the Underworld', async ({ page }) => {
		await diveButton(page).click();
		await expectUnderworld(page);
	});

	test('a short downward wheel reaches the Underworld', async ({ page }) => {
		await centerMouse(page);
		await page.mouse.wheel(0, 120);
		await expectUnderworld(page);
	});

	test('ArrowDown with the body focused reaches the Underworld', async ({ page }) => {
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
		await page.keyboard.press('ArrowDown');
		await expectUnderworld(page);
	});
});

test.describe('focus after a transition', () => {
	// hooks.settled() runs right after the layer changes; the page awaits tick() before focusing.
	test.beforeEach(async ({ page }) => {
		await skipIntro(page);
		await openHome(page);
	});

	test('a button dive moves focus to the Underworld heading', async ({ page }) => {
		await diveButton(page).click();
		await expectUnderworld(page);
		await expect(page.locator('#home-name')).toBeFocused({ timeout: 2000 });
	});

	test('a button rise moves focus to the Dive button', async ({ page }) => {
		await diveButton(page).click();
		await landed(page);
		await returnButton(page).click();
		await expectSurface(page);
		await expect(diveButton(page)).toBeFocused({ timeout: 2000 });
	});
});

test.describe('input lock', () => {
	test('input during a dive and momentum during the cooldown change nothing', async ({ page }) => {
		await skipIntro(page);
		await openHome(page);
		await centerMouse(page);
		const before = await historyLength(page);
		await recordLayers(page);
		await diveButton(page).click();
		// Everything below lands inside the 1 s dive.
		await page.mouse.wheel(0, 120);
		await page.mouse.wheel(0, 120);
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('PageDown');
		await page.keyboard.press('Space');
		expect(await scene(page).getAttribute('data-scene-layer')).toBe('diving');

		await waitLayer(page, 'underworld');
		const landedAt = Date.now();
		// Trackpad momentum right after landing: neither scrolls nor rises.
		await page.mouse.wheel(0, 400);
		await page.mouse.wheel(0, 400);
		await page.mouse.wheel(0, -400);
		await page.mouse.wheel(0, -400);
		expect(Date.now() - landedAt).toBeLessThan(450);
		await page.waitForTimeout(300);
		expect(await scrollY(page)).toBe(0);
		await page.waitForTimeout(COOLDOWN);
		await expectUnderworld(page);
		expect(await page.evaluate(() => window.__sceneLayers)).toEqual(['diving', 'underworld']);
		expect(await historyLength(page)).toBe(before + 1);
		expect(await returnButton(page).getAttribute('data-pull')).toBe('0.00');

		// The lock is only the cooldown: the Underworld scrolls normally afterwards.
		await page.mouse.wheel(0, 400);
		await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
	});
});

test.describe('rise', () => {
	test.beforeEach(async ({ page }) => {
		await skipIntro(page);
		await openHome(page);
		await diveButton(page).click();
		await landed(page);
	});

	test('the Surface button rises', async ({ page }) => {
		await returnButton(page).click();
		await expectSurface(page);
	});

	test('browser Back rises', async ({ page }) => {
		await page.goBack();
		await expectSurface(page);
		await expect(page).toHaveURL(/\/$/);
	});
});

test.describe('deliberate pull', () => {
	test.beforeEach(async ({ page }) => {
		await skipIntro(page);
		await openHome(page);
		await centerMouse(page);
		await diveButton(page).click();
		await landed(page);
		expect(await scrollY(page)).toBe(0);
	});

	test('a short pull shows progress and lets go; a full fresh pull rises', async ({ page }) => {
		const ring = returnButton(page);
		await page.waitForTimeout(400);
		await page.mouse.wheel(0, -60);
		await page.mouse.wheel(0, -60);
		const partial = Number(await ring.getAttribute('data-pull'));
		expect(partial).toBeGreaterThan(0);
		expect(partial).toBeLessThan(1);
		await expect(ring).toHaveAttribute('data-pull', '0.00');
		await page.waitForTimeout(400);
		await expectUnderworld(page);

		await page.mouse.wheel(0, -100);
		await page.mouse.wheel(0, -100);
		await page.mouse.wheel(0, -100);
		await expectSurface(page);
	});

	test('upward momentum arriving from below never rises', async ({ page }) => {
		const ring = returnButton(page);
		for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 400);
		await expect.poll(() => scrollY(page)).toBeGreaterThan(300);
		// One unbroken upward stream: it reaches the top and keeps coming well past the dwell.
		const start = Date.now();
		let maxPull = 0;
		while (Date.now() - start < 1200) {
			await page.mouse.wheel(0, -120);
			maxPull = Math.max(maxPull, Number(await ring.getAttribute('data-pull')));
		}
		await page.waitForTimeout(300);
		expect(await scrollY(page)).toBe(0);
		expect(maxPull).toBe(0);
		await expectUnderworld(page);

		// After a real pause the same gesture is a deliberate pull.
		await page.waitForTimeout(400);
		await page.mouse.wheel(0, -100);
		await page.mouse.wheel(0, -100);
		await page.mouse.wheel(0, -100);
		await expectSurface(page);
	});
});

test.describe('history', () => {
	test('mixed dive/rise cycles, Back and Forward included, keep history.length constant', async ({
		page
	}) => {
		await skipIntro(page);
		await openHome(page);
		await centerMouse(page);
		const start = await historyLength(page);
		const lengths: number[] = [];

		await diveButton(page).click();
		await landed(page);
		lengths.push(await historyLength(page));
		await returnButton(page).click();
		await surfaced(page);
		lengths.push(await historyLength(page));

		await page.mouse.wheel(0, 120);
		await landed(page);
		lengths.push(await historyLength(page));
		await page.goBack();
		await surfaced(page);
		lengths.push(await historyLength(page));

		await page.goForward();
		await landed(page);
		lengths.push(await historyLength(page));
		await returnButton(page).click();
		await surfaced(page);
		lengths.push(await historyLength(page));

		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press('ArrowDown');
		await landed(page);
		lengths.push(await historyLength(page));
		await returnButton(page).click();
		await surfaced(page);
		lengths.push(await historyLength(page));

		expect(lengths).toEqual(Array(8).fill(start + 1));
	});
});

test.describe('Projects round trip keeps the layer', () => {
	async function toProjects(page: Page) {
		await page.locator('[data-home-header]').getByRole('link', { name: 'Projects' }).click();
		await expect(page).toHaveURL(/\/projects\/?$/);
		await expect(page.locator('main')).toHaveAttribute('data-experience-ready', 'true');
		await expect(page.locator('[data-route-transition]')).toHaveAttribute(
			'data-route-transition',
			'false'
		);
	}

	test.beforeEach(async ({ page }) => {
		await skipIntro(page);
		await openHome(page);
	});

	test('Underworld → Projects → Home link returns to the Underworld', async ({ page }) => {
		await diveButton(page).click();
		await landed(page);
		await toProjects(page);
		await page.getByRole('link', { name: 'Home', exact: true }).click();
		await expect(page.locator('[data-home-ready]')).toHaveAttribute('data-home-ready', 'true');
		await expectUnderworld(page);
		const length = await historyLength(page);
		// The restored layer still rises without growing history.
		await page.waitForTimeout(COOLDOWN);
		await returnButton(page).click();
		await expectSurface(page);
		expect(await historyLength(page)).toBe(length);
	});

	test('Underworld → Projects → browser Back returns to the Underworld', async ({ page }) => {
		await diveButton(page).click();
		await landed(page);
		await toProjects(page);
		await page.goBack();
		await expect(page.locator('[data-home-ready]')).toHaveAttribute('data-home-ready', 'true');
		await expectUnderworld(page);
	});

	test('Surface → Projects → Home link returns to the Surface', async ({ page }) => {
		await toProjects(page);
		await page.getByRole('link', { name: 'Home', exact: true }).click();
		await expect(page.locator('[data-home-ready]')).toHaveAttribute('data-home-ready', 'true');
		await expectSurface(page);
	});
});

test.describe('reduced motion', () => {
	test('skips the loader, swaps layers with a short fade and leaves the GPU idle', async ({
		page
	}) => {
		await instrumentScene(page);
		await page.emulateMedia({ reducedMotion: 'reduce' });
		// No intro key: reduced motion itself must skip the 1.8 s loader.
		await page.goto('/');
		await expect(page.locator('[data-loader-state]')).toHaveAttribute(
			'data-loader-state',
			'complete',
			{ timeout: 1000 }
		);
		await expect(scene(page)).toHaveAttribute('data-scene-status', 'ready');
		await expectSurface(page);

		const idle = async () => {
			// Let initial resize/intersection notifications settle, then expect zero frames.
			await page.waitForTimeout(400);
			const before = await homeContext(page);
			await page.mouse.move(200, 300);
			await page.mouse.move(900, 500);
			await page.waitForTimeout(700);
			const after = await homeContext(page);
			expect(before.draws + before.instanced).toBeGreaterThan(0);
			expect(after.draws).toBe(before.draws);
			expect(after.instanced).toBe(before.instanced);
		};
		await idle();

		const swap = (selector: string, target: string) =>
			page.evaluate(
				([selector, target]) =>
					new Promise<{ ms: number; fades: string[]; opacities: string[] }>((resolve) => {
						const element = document.querySelector<HTMLElement>('.home-scene')!;
						const canvas = element.querySelector('canvas')!;
						const fades: string[] = [];
						const opacities: string[] = [];
						const start = performance.now();
						const observer = new MutationObserver(() => {
							fades.push(element.style.getPropertyValue('--scene-fade'));
							opacities.push(canvas.style.opacity);
							if (element.getAttribute('data-scene-layer') === target) {
								observer.disconnect();
								resolve({ ms: performance.now() - start, fades, opacities });
							}
						});
						observer.observe(element, { attributes: true, subtree: true });
						document.querySelector<HTMLElement>(selector)!.click();
					}),
				[selector, target]
			);

		const dive = await swap('[aria-label="Dive into the portfolio"]', 'underworld');
		expect(dive.ms).toBeLessThan(700);
		expect(dive.fades).toContain('220ms');
		expect(dive.opacities).toContain('0');
		await expectUnderworld(page);
		await expect(scene(page).locator('canvas')).toHaveCSS('opacity', '1');
		await idle();

		const rise = await swap('[data-surface-return]', 'surface');
		expect(rise.ms).toBeLessThan(900);
		expect(rise.fades).toContain('220ms');
		await expectSurface(page);
	});
});

test.describe('WebGL2 unavailable', () => {
	test('the CSS fallback carries the dive and the rise', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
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
		await skipIntro(page);
		await openHome(page, 'fallback');
		const fallback = page.locator('.scene-fallback');
		await expect(fallback).toBeVisible();
		await expect(fallback).toHaveAttribute('data-fallback-layer', 'surface');
		await expect(fallback).toHaveCSS('opacity', '1');
		await expect(scene(page).locator('canvas')).toHaveCSS('opacity', '0');
		await expectSurface(page);

		await diveButton(page).click();
		await landed(page);
		await expect(fallback).toHaveAttribute('data-fallback-layer', 'underworld');
		await expect(fallback).toHaveCSS('opacity', '1');
		await expect(scene(page)).toHaveAttribute('data-scene-status', 'fallback');

		await returnButton(page).click();
		await expectSurface(page);
		await expect(fallback).toHaveAttribute('data-fallback-layer', 'surface');
		await expect(fallback).toHaveCSS('opacity', '1');
		expect(errors).toEqual([]);
	});
});

test.describe('renderer', () => {
	test('one canvas and context; only the active layer draws; hidden and departed scenes stop', async ({
		page
	}) => {
		await instrumentScene(page);
		await skipIntro(page);
		await openHome(page);
		await expect(scene(page)).toHaveAttribute('data-scene-flowers', /^[1-9]\d*$/);
		await expect(page.locator('canvas')).toHaveCount(1);
		await expect(scene(page).locator('canvas')).toHaveCount(1);
		// The Surface draws its meadow as instances every frame.
		await expect.poll(async () => (await homeContext(page))?.instanced ?? 0).toBeGreaterThan(0);
		const surfaceA = await homeContext(page);
		await page.waitForTimeout(300);
		const surfaceB = await homeContext(page);
		expect(surfaceB.instanced).toBeGreaterThan(surfaceA.instanced);
		expect(surfaceB.draws).toBeGreaterThan(surfaceA.draws);

		// (a) Underworld: the meadow stops, the Underworld keeps drawing, still one context.
		await diveButton(page).click();
		await landed(page);
		const underA = await homeContext(page);
		await page.waitForTimeout(500);
		const underB = await homeContext(page);
		expect(underB.instanced).toBe(underA.instanced);
		expect(underB.draws).toBeGreaterThan(underA.draws);
		await expect(page.locator('canvas')).toHaveCount(1);
		const contexts = await probe(page);
		expect(contexts.gl).toBe(1);
		expect(contexts.contexts.filter((entry) => entry.home)).toHaveLength(1);

		// (b) Hidden tab: no frames at all; visible again: frames resume.
		await page.evaluate(() => {
			Object.defineProperty(document, 'hidden', { configurable: true, value: true });
			Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(scene(page)).toHaveAttribute('data-scene-status', 'paused');
		const hiddenA = await homeContext(page);
		await page.waitForTimeout(500);
		const hiddenB = await homeContext(page);
		expect(hiddenB.draws).toBe(hiddenA.draws);
		expect(hiddenB.instanced).toBe(hiddenA.instanced);
		await page.evaluate(() => {
			const own = document as unknown as Record<string, unknown>;
			delete own.hidden;
			delete own.visibilityState;
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(scene(page)).toHaveAttribute('data-scene-status', 'ready');
		await expect.poll(async () => (await homeContext(page)).draws).toBeGreaterThan(hiddenB.draws);

		// (c) Leaving for /projects stops the home context and releases everything it made.
		await page.locator('[data-home-header]').getByRole('link', { name: 'Projects' }).click();
		await expect(page).toHaveURL(/\/projects\/?$/);
		await expect(page.locator('.home-scene')).toHaveCount(0);
		await expect
			.poll(async () => (await homeContext(page)).alive)
			.toEqual({ Buffer: 0, Program: 0, Shader: 0, Texture: 0, Framebuffer: 0, VertexArray: 0 });
		const gone = await homeContext(page);
		// three.js never deletes its init-time scratch objects; forceContextLoss() releases them.
		expect(gone.lost).toBe(true);
		expect(gone.internal).toEqual({ ...gone.internal, Buffer: 0, Program: 0, Shader: 0 });
		expect(gone.created.Program).toBeGreaterThan(0);
		expect(gone.created.Buffer).toBeGreaterThan(0);
		await page.waitForTimeout(400);
		const after = await homeContext(page);
		expect(after.draws).toBe(gone.draws);
		expect(after.instanced).toBe(gone.instanced);
	});
});

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 },
	{ width: 360, height: 800 }
]) {
	test.describe(`layout ${viewport.width}×${viewport.height}`, () => {
		test.use({ viewport });

		test('no horizontal overflow; Dive and TopNav fit without covering the title', async ({
			page
		}) => {
			await skipIntro(page);
			await openHome(page);
			await expectSurface(page);
			const overflow = () =>
				page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			const inside = async (selector: string) => {
				const box = (await page.locator(selector).first().boundingBox())!;
				expect(box, selector).not.toBeNull();
				expect(box.x, selector).toBeGreaterThanOrEqual(0);
				expect(box.y, selector).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width, selector).toBeLessThanOrEqual(viewport.width + 0.5);
				expect(box.y + box.height, selector).toBeLessThanOrEqual(viewport.height + 0.5);
				return box;
			};
			expect(await overflow()).toBeLessThanOrEqual(0);
			const title = await inside('#surface-title');
			const button = await inside('[aria-label="Dive into the portfolio"]');
			const header = await inside('[data-home-header]');
			await inside('[data-home-header] .projects-link');
			await inside('[data-home-header] .audio-controls');
			expect(header.y + header.height).toBeLessThanOrEqual(title.y);
			expect(button.y).toBeGreaterThanOrEqual(title.y + title.height);

			await diveButton(page).click();
			await landed(page);
			expect(await overflow()).toBeLessThanOrEqual(0);
			await inside('[data-home-header] .projects-link');
			await inside('[data-surface-return]');
		});
	});
}

/** Browser audio is replaced, the app's audio manager is not (same approach as audio.spec). */
async function mockSceneAudio(page: Page) {
	await page.addInitScript(() => {
		const probe: SceneAudioProbe = { sources: [] };
		window.__sceneAudio = probe;
		const names = new WeakMap<ArrayBuffer, string>();
		const arrayBuffer = Response.prototype.arrayBuffer;
		Response.prototype.arrayBuffer = async function (this: Response) {
			const data = await arrayBuffer.call(this);
			names.set(data, this.url.split('/').pop()!.replace('.mp3', ''));
			return data;
		};
		class MockAudioContext extends EventTarget {
			state: AudioContextState = 'suspended';
			destination = {};
			private origin = performance.now();
			get currentTime() {
				return (performance.now() - this.origin) / 1000;
			}
			resume() {
				this.state = 'running';
				return Promise.resolve();
			}
			close() {
				this.state = 'closed';
				return Promise.resolve();
			}
			decodeAudioData(data: ArrayBuffer) {
				return Promise.resolve({ kind: names.get(data) ?? 'unknown', duration: 3 });
			}
			createBufferSource() {
				const record: SceneAudioSource = {
					kind: 'unknown',
					stops: 0,
					endedAt: null,
					end() {
						record.endedAt = performance.now();
						source.onended?.();
					}
				};
				const source = {
					buffer: null as { kind: string } | null,
					onended: null as (() => void) | null,
					connect() {},
					disconnect() {},
					start() {
						record.kind = source.buffer!.kind;
						probe.sources.push(record);
					},
					stop() {
						record.stops++;
					}
				};
				return source;
			}
			createGain() {
				return { gain: { value: 0 }, connect() {}, disconnect() {} };
			}
		}
		window.AudioContext = MockAudioContext as unknown as typeof AudioContext;
		const paused = new WeakMap<HTMLMediaElement, boolean>();
		const opening = new WeakMap<HTMLMediaElement, SceneAudioSource>();
		Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
			configurable: true,
			get() {
				return paused.get(this) ?? true;
			}
		});
		HTMLMediaElement.prototype.play = function () {
			paused.set(this, false);
			// The opening treasure is the native preload='auto' clip.
			if (this.preload === 'auto' && !opening.has(this)) {
				const record: SceneAudioSource = {
					kind: 'treasure',
					stops: 0,
					endedAt: null,
					end: () => {
						record.endedAt = performance.now();
						paused.set(this, true);
						this.dispatchEvent(new Event('ended'));
					}
				};
				opening.set(this, record);
				probe.sources.push(record);
			}
			return Promise.resolve();
		};
		HTMLMediaElement.prototype.pause = function () {
			const record = opening.get(this);
			if (record && !this.paused && record.endedAt === null) record.stops++;
			paused.set(this, true);
		};
	});
}

test.describe('scene audio', () => {
	test('a dive never cuts the opening treasure; a later rise plays one swoop', async ({ page }) => {
		await mockSceneAudio(page);
		await page.goto('/');
		await expect(page.locator('[data-loader-state]')).toHaveAttribute(
			'data-loader-state',
			'complete'
		);
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'surface');
		const sources = () =>
			page.evaluate(() =>
				window.__sceneAudio.sources.map(({ kind, stops, endedAt }) => ({
					kind,
					stops,
					ended: endedAt !== null
				}))
			);
		expect(await sources()).toEqual([{ kind: 'treasure', stops: 0, ended: false }]);
		const controls = page.locator('[data-home-header] .audio-controls');
		await expect(controls).toHaveAttribute('data-audio-muted', 'false');
		await expect(controls).toHaveAttribute('data-audio-sfx', 'treasure');

		// A real click unlocks audio, then the dive itself is a real click mid-treasure.
		const size = page.viewportSize()!;
		await page.mouse.click(24, size.height - 24);
		await diveButton(page).click();
		await landed(page);
		expect(await sources()).toEqual([{ kind: 'treasure', stops: 0, ended: false }]);
		await expect(controls).toHaveAttribute('data-audio-sfx', 'treasure');

		await page.evaluate(() => window.__sceneAudio.sources[0].end());
		await expect(controls).toHaveAttribute('data-audio-sfx', 'none');
		await returnButton(page).click();
		await expectSurface(page);
		await expect.poll(sources).toEqual([
			{ kind: 'treasure', stops: 0, ended: true },
			{ kind: 'swoop', stops: 0, ended: false }
		]);
	});
});
