import { expect, test, type Page } from '@playwright/test';
import { DIVE, RISE, TIMING } from '../src/lib/scene/timing';
import {
	diveButton,
	homeContext,
	instrumentScene,
	openHome,
	panel,
	panelToggle,
	returnButton,
	scene,
	skipIntro,
	VALLEY
} from './helpers';

const PANEL_KEY = 'ozerk.home-panel.v1';
const COOLDOWN = TIMING.cooldown + 100;
const storedPanel = (page: Page) =>
	page.evaluate((key) => window.sessionStorage.getItem(key), PANEL_KEY);

async function landed(page: Page) {
	await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
	await expect(panelToggle(page)).toBeVisible();
	await page.waitForTimeout(COOLDOWN);
}

/**
 * Opens Home with the Underworld layer already built, so timings measure the transition.
 * The chunk alone is not enough: init (valley, nav grid, shader precompile) runs after it and
 * can outlast holdMax under SwiftShader. Init's last step requests the horse model.
 */
async function openWarm(page: Page) {
	const built = page.waitForResponse((response) => /\/models\/horse\.glb/.test(response.url()), {
		timeout: 30_000
	});
	await openHome(page, 'ready', VALLEY);
	await built;
	await page.waitForTimeout(500);
}

test.describe('valley', () => {
	test('the ASCII post pass draws every frame once landed', async ({ page }) => {
		await instrumentScene(page);
		await skipIntro(page);
		await openWarm(page);
		await diveButton(page).click();
		await landed(page);
		const a = await homeContext(page);
		await page.waitForTimeout(400);
		const b = await homeContext(page);
		expect(b.post).toBeGreaterThan(a.post);
	});

	test('dive and rise take the durations in timing.ts', async ({ page }) => {
		await skipIntro(page);
		await openWarm(page);
		// Click in the page, then time the flips on raf so test latency does not count.
		const run = (selector: string, from: string, to: string) =>
			page.evaluate(
				([selector, from, to]) =>
					new Promise<{ ms: number; between: string[] }>((resolve) => {
						const element = document.querySelector('.home-scene')!;
						const between: string[] = [];
						const start = performance.now();
						const tick = () => {
							const layer = element.getAttribute('data-scene-layer')!;
							if (layer !== from && !between.includes(layer)) between.push(layer);
							if (layer === to) resolve({ ms: performance.now() - start, between });
							else requestAnimationFrame(tick);
						};
						document.querySelector<HTMLElement>(selector)!.click();
						requestAnimationFrame(tick);
					}),
				[selector, from, to]
			);

		const dive = await run('[aria-label="Dive into the portfolio"]', 'surface', 'underworld');
		expect(dive.between).toContain('diving');
		expect(dive.ms).toBeGreaterThanOrEqual(DIVE.out + DIVE.in - 100);
		expect(dive.ms).toBeLessThan(DIVE.total + 1000);
		await landed(page);

		const rise = await run('[data-surface-return]', 'underworld', 'surface');
		expect(rise.between).toContain('rising');
		expect(rise.ms).toBeGreaterThanOrEqual(RISE.out + RISE.in - 100);
		expect(rise.ms).toBeLessThan(RISE.total + 1000);
	});

	test('the panel starts closed, pulses once, and opens and closes with focus handling', async ({
		page
	}) => {
		await skipIntro(page);
		await openWarm(page);
		await expect.poll(() => storedPanel(page)).toBeNull();
		await diveButton(page).click();
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
		const toggle = panelToggle(page);
		await expect(toggle).toBeVisible();
		await expect(toggle).toHaveAccessibleName('Profile');
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await expect(toggle).toHaveClass(/panel-toggle-pulse/);
		await expect(panel(page)).toHaveAttribute('data-panel', 'closed');
		await expect(panel(page)).toHaveAttribute('inert');
		expect(await storedPanel(page)).toBe('closed');
		await page.waitForTimeout(COOLDOWN);

		await toggle.click();
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await expect(panel(page)).not.toHaveAttribute('inert');
		await expect(page.locator('#home-name')).toBeFocused();
		expect(await storedPanel(page)).toBe('open');

		await page.keyboard.press('Escape');
		await expect(panel(page)).toHaveAttribute('data-panel', 'closed');
		await expect(toggle).toBeFocused();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');

		await toggle.click();
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		await page.getByRole('button', { name: 'Close profile' }).click();
		await expect(panel(page)).toHaveAttribute('data-panel', 'closed');
		await expect(toggle).toBeFocused();

		// The choice survives a rise and the next dive.
		await toggle.click();
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		await returnButton(page).click();
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'surface');
		await page.waitForTimeout(COOLDOWN);
		await diveButton(page).click();
		await expect(scene(page)).toHaveAttribute('data-scene-layer', 'underworld');
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		await expect(toggle).not.toHaveClass(/panel-toggle-pulse/);
	});

	test('reduced motion: no pulse and a short opacity-only panel', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await skipIntro(page);
		await openHome(page);
		await diveButton(page).click();
		await landed(page);
		const toggle = panelToggle(page);
		await expect(toggle).not.toHaveClass(/panel-toggle-pulse/);
		const style = () =>
			panel(page).evaluate((element) => {
				const css = getComputedStyle(element);
				return { transform: css.transform, duration: css.transitionDuration, opacity: css.opacity };
			});
		const closed = await style();
		expect(closed.transform).toBe('none');
		expect(closed.opacity).toBe('0');
		await toggle.click();
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		const open = await style();
		expect(open.transform).toBe('none');
		expect(Number.parseFloat(open.duration) * 1000).toBeLessThanOrEqual(TIMING.panelReduced);
		await expect(panel(page)).toHaveCSS('opacity', '1');
	});
});

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false });

	test('the profile is a static open panel', async ({ page }) => {
		await page.goto('/');
		await expect(panel(page)).toHaveAttribute('data-panel', 'open');
		await expect(panel(page)).not.toHaveAttribute('inert');
		await expect(page.locator('#home-name')).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Experiences' })).toBeVisible();
	});
});
