import { expect, test, type Page } from '@playwright/test';
import { TIMING } from '../src/lib/scene/timing';
import { diveButton, openHome, panelToggle, scene, skipIntro } from './helpers';

/**
 * Regression (Adım 2): after the first dive the horse ignored WASD and taps, while a reload
 * straight into the Underworld worked. Reads the horse's world position through the layer's
 * opt-in probe (`window.__underworldProbe`, written only when a test installs it).
 */

type Probe = { ready?: boolean; input?: boolean; x?: number; z?: number; steps?: number };

declare global {
	interface Window {
		__underworldProbe?: Probe;
	}
}

async function installProbe(page: Page) {
	await page.addInitScript(() => {
		window.__underworldProbe = {};
	});
}

const readProbe = (page: Page) => page.evaluate(() => ({ ...window.__underworldProbe }));

/** Waits for the horse to be placed and ready, then past the landing cooldown. */
async function horseReady(page: Page) {
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
	await expect(panelToggle(page)).toBeVisible();
	await page.waitForFunction(() => window.__underworldProbe?.ready === true, undefined, {
		timeout: 30_000
	});
	await page.waitForTimeout(TIMING.cooldown + 400);
}

const moved = (a: Probe, b: Probe) => Math.hypot((b.x ?? 0) - (a.x ?? 0), (b.z ?? 0) - (a.z ?? 0));

async function holdKey(page: Page, key: string, ms: number) {
	const before = await readProbe(page);
	await page.keyboard.down(key);
	await page.waitForTimeout(ms);
	await page.keyboard.up(key);
	await page.waitForTimeout(300);
	return { before, after: await readProbe(page) };
}

/** A tap on open ground below the horse (lower third, centre: no UI there with the panel closed). */
async function tapGround(page: Page) {
	const before = await readProbe(page);
	const view = page.viewportSize()!;
	await page.mouse.click(view.width * 0.5, view.height * 0.85);
	await page.waitForTimeout(1500);
	return { before, after: await readProbe(page) };
}

test.describe('horse input after the dive', () => {
	test.beforeEach(async ({ page }) => {
		await skipIntro(page);
		await installProbe(page);
	});

	test('the first dive leaves the horse controllable by keys and taps', async ({ page }) => {
		test.setTimeout(90_000);
		await openHome(page);
		await diveButton(page).click();
		await horseReady(page);

		const state = await readProbe(page);
		expect.soft(state.input, 'world input enabled after the dive').toBe(true);

		const keys = await holdKey(page, 'w', 1200);
		expect(moved(keys.before, keys.after), 'W moves the horse').toBeGreaterThan(0.5);
		// Adım 3: the footfall hook fires while it moves (four hooves per stride).
		expect(
			(keys.after.steps ?? 0) - (keys.before.steps ?? 0),
			'hoof landings while trotting'
		).toBeGreaterThanOrEqual(4);

		const tap = await tapGround(page);
		expect(moved(tap.before, tap.after), 'a tap sends the horse').toBeGreaterThan(0.3);
	});

	test('control: a reload straight into the Underworld also moves the horse', async ({ page }) => {
		test.setTimeout(90_000);
		await openHome(page);
		await diveButton(page).click();
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
		await page.reload();
		await horseReady(page);

		expect((await readProbe(page)).input).toBe(true);
		const keys = await holdKey(page, 'w', 1200);
		expect(moved(keys.before, keys.after)).toBeGreaterThan(0.5);
	});
});
