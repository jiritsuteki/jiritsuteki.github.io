import { expect, test, type Page } from '@playwright/test';
import { TIMING } from '../src/lib/scene/timing';
import {
	diveButton,
	disableWebGL,
	homeContext,
	instrumentScene,
	openHome,
	panel,
	panelToggle,
	probe,
	returnButton,
	scene,
	skipIntro,
	VALLEY,
	waitLayer
} from './helpers';

/** Input stays locked TIMING.cooldown after a transition settles; the margin covers the dev server. */
const COOLDOWN = TIMING.cooldown + 100;

type SceneAudioSource = { kind: string; stops: number; endedAt: number | null; end(): void };
type SceneAudioProbe = { sources: SceneAudioSource[] };

declare global {
	interface Window {
		__sceneLayers: string[];
		__sceneAudio: SceneAudioProbe;
	}
}

async function expectUnderworld(page: Page) {
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
	await expect(panel(page)).toHaveAttribute('data-home-layer', 'underworld');
	// Home never scrolls the document. The content lives in a panel behind a toggle; without
	// WebGL there is no world to look at, so the panel is forced open and has no toggle.
	await expect(page.locator('html')).toHaveAttribute('data-scene-lock');
	if ((await scene(page).getAttribute('data-scene-status')) === 'fallback') {
		await expect(page.locator('#home-name')).toBeVisible();
	} else {
		await expect(panelToggle(page)).toBeVisible();
	}
	await expect(page.locator('#surface-title')).toBeHidden();
	await expect(returnButton(page)).toBeVisible();
}

async function expectSurface(page: Page) {
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'surface');
	const main = page.locator('main.home-main');
	await expect(main).toHaveAttribute('data-home-layer', 'surface');
	await expect(main).toHaveAttribute('inert');
	await expect(main).toHaveAttribute('data-panel', 'closed');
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

	test('a button dive moves focus to the panel toggle', async ({ page }) => {
		await diveButton(page).click();
		await expectUnderworld(page);
		await expect(panelToggle(page)).toBeFocused({ timeout: 2000 });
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
		// Everything below lands inside the dive.
		await page.mouse.wheel(0, 120);
		await page.mouse.wheel(0, 120);
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('PageDown');
		await page.keyboard.press('Space');
		expect(await scene(page).getAttribute('data-scene-layer')).toBe('diving');

		await waitLayer(page, 'underworld');
		// Trackpad momentum right after landing: neither scrolls nor rises.
		await page.mouse.wheel(0, 400);
		await page.mouse.wheel(0, 400);
		await page.mouse.wheel(0, -400);
		await page.mouse.wheel(0, -400);
		await page.waitForTimeout(300);
		expect(await scrollY(page)).toBe(0);
		await page.waitForTimeout(COOLDOWN);
		await expectUnderworld(page);
		expect(await page.evaluate(() => window.__sceneLayers)).toEqual(['diving', 'underworld']);
		expect(await historyLength(page)).toBe(before + 1);
		expect(await returnButton(page).getAttribute('data-pull')).toBe('0.00');

		// The lock is only the cooldown, and the document never scrolls: the panel does, once open.
		await page.mouse.wheel(0, 400);
		expect(await scrollY(page)).toBe(0);
		await panelToggle(page).click();
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		// Wheel only once the drawer has finished sliding in under the pointer.
		await expect(panel(page)).toHaveCSS('transform', 'none');
		await page.mouse.move(1100, 450);
		await page.mouse.wheel(0, 400);
		await expect.poll(() => panel(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		expect(await scrollY(page)).toBe(0);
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
		// Over the world, clear of the right-hand panel.
		await page.mouse.move(100, 450);
		await diveButton(page).click();
		await landed(page);
		expect(await scrollY(page)).toBe(0);
	});

	// Phase 3A: the wheel over the world zooms the camera; there is no pull-to-rise any more.
	// Rising is only the ↑ Surface button and browser Back.
	test('the wheel over the world zooms and never pulls or rises; ↑ Surface rises', async ({
		page
	}) => {
		const ring = returnButton(page);
		await page.waitForTimeout(400);
		for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
		for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 120);
		await page.waitForTimeout(400);
		await expect(ring).toHaveAttribute('data-pull', '0.00');
		expect(await scrollY(page)).toBe(0);
		await expectUnderworld(page);

		await ring.click();
		await expectSurface(page);
	});

	test('upward momentum inside the open panel never rises; Esc closes it', async ({ page }) => {
		const ring = returnButton(page);
		await panelToggle(page).click();
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		// Wheel only once the drawer has finished sliding in under the pointer.
		await expect(panel(page)).toHaveCSS('transform', 'none');
		await page.mouse.move(1100, 450);
		for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 400);
		await expect.poll(() => panel(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
		// One unbroken upward stream: it reaches the panel top and keeps coming past the dwell.
		const start = Date.now();
		let maxPull = 0;
		while (Date.now() - start < 1200) {
			await page.mouse.wheel(0, -120);
			maxPull = Math.max(maxPull, Number(await ring.getAttribute('data-pull')));
		}
		await expect.poll(() => panel(page).evaluate((el) => el.scrollTop)).toBe(0);
		expect(maxPull).toBe(0);
		expect(await scrollY(page)).toBe(0);
		await expectUnderworld(page);

		await page.keyboard.press('Escape');
		await expect(panel(page)).toHaveAttribute('data-panel', 'closed');
		await expect(panelToggle(page)).toBeFocused();
		await expectUnderworld(page);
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
						const canvas = element.querySelector<HTMLElement>('.scene-stage')!;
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
		await expect(scene(page).locator('.scene-stage')).toHaveCSS('opacity', '1');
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
		await disableWebGL(page);
		await skipIntro(page);
		await openHome(page, 'fallback');
		const fallback = page.locator('.scene-fallback');
		await expect(fallback).toBeVisible();
		await expect(fallback).toHaveAttribute('data-fallback-layer', 'surface');
		await expect(fallback).toHaveCSS('opacity', '1');
		await expect(scene(page).locator('.scene-stage')).toHaveCSS('opacity', '0');
		await expectSurface(page);

		await diveButton(page).click();
		await landed(page);
		await expect(fallback).toHaveAttribute('data-fallback-layer', 'underworld');
		await expect(fallback).toHaveCSS('opacity', '1');
		// Nothing to look at but the content: the panel is forced open and cannot be closed.
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		await expect(panelToggle(page)).toBeHidden();
		await expect(page.getByRole('button', { name: 'Close profile' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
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
		await openHome(page, 'ready', VALLEY);
		await expect(scene(page)).toHaveAttribute('data-scene-flowers', /^[1-9]\d*$/);
		await expect(page.locator('canvas')).toHaveCount(1);
		await expect(scene(page).locator('canvas')).toHaveCount(1);
		// The Surface draws its meadow as instances every frame, with no post pass.
		await expect.poll(async () => (await homeContext(page))?.instanced ?? 0).toBeGreaterThan(0);
		const surfaceA = await homeContext(page);
		await page.waitForTimeout(300);
		const surfaceB = await homeContext(page);
		expect(surfaceB.instanced).toBeGreaterThan(surfaceA.instanced);
		expect(surfaceB.draws).toBeGreaterThan(surfaceA.draws);
		expect(surfaceB.post).toBe(0);

		// (a) Underworld: its ASCII post pass keeps drawing every frame, still one context.
		await diveButton(page).click();
		await landed(page);
		const underA = await homeContext(page);
		await page.waitForTimeout(500);
		const underB = await homeContext(page);
		expect(underB.post).toBeGreaterThan(underA.post);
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
		expect(hiddenB.post).toBe(hiddenA.post);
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
		expect(after.post).toBe(gone.post);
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
			await inside('#home-panel-toggle');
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
