import { expect, test } from '@playwright/test';
import { TIMING } from '../src/lib/scene/timing';
import { diveButton, openHome, panelToggle, returnButton, scene, skipIntro } from './helpers';

/**
 * The Underworld is the wave. It needs WebGPU on a real graphics card, which test machines do not
 * have: there the film of the same place must stand in, and nothing may break.
 */
test.describe('wave without WebGPU', () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() =>
			Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined })
		);
		await skipIntro(page);
	});

	test('the dive leads to the film, the rise puts it away', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		await openHome(page);
		const film = scene(page).locator('[data-wave-film]');
		await expect(film).toBeAttached();
		// Not fetched before anyone goes down.
		await expect(film).not.toHaveAttribute('src');

		await diveButton(page).click();
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
		await expect(panelToggle(page)).toBeVisible();
		await expect(film).toHaveCSS('opacity', '1');
		await expect
			.poll(() => film.evaluate((video: HTMLVideoElement) => video.currentTime))
			.toBeGreaterThan(0.2);
		await expect(page.locator('[data-world-hint]')).toContainText('recording');
		await expect(scene(page)).toHaveAttribute('data-scene-status', 'ready');

		await page.waitForTimeout(TIMING.cooldown + 100);
		await returnButton(page).click();
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'surface');
		await expect(film).toBeHidden();
		expect(await film.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
		expect(errors).toEqual([]);
	});

	test('the horse and its model are not fetched', async ({ page }) => {
		const models: string[] = [];
		page.on('request', (request) => {
			if (request.url().includes('/models/')) models.push(request.url());
		});
		await openHome(page);
		await diveButton(page).click();
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
		await page.waitForTimeout(500);
		expect(models).toEqual([]);
	});
});
