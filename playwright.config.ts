import { defineConfig } from '@playwright/test';

// Default: the production build (prerendered static pages, what GitHub Pages serves). Against the
// unbundled dev server, SSR of "/" took 3–4 s and hydration 9–12 s under SwiftShader load, so
// readiness waits timed out at random (Adım 2). Tests tagged @dev-source replace a dev source
// module with page.route, so they alone run against `npm run dev`.
// `PW_DEV=1` runs everything against the dev server; PLAYWRIGHT_BASE_URL targets a running server.
const external = process.env.PLAYWRIGHT_BASE_URL;
const devOnly = Boolean(process.env.PW_DEV);
const BUILD_URL = 'http://127.0.0.1:4179';
const DEV_URL = 'http://127.0.0.1:4178';

const buildServer = {
	command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4179 --strictPort',
	url: BUILD_URL,
	reuseExistingServer: !process.env.CI,
	timeout: 180_000
};
const devServer = {
	command: 'npm run dev -- --host 127.0.0.1 --port 4178 --strictPort',
	url: DEV_URL,
	reuseExistingServer: !process.env.CI,
	timeout: 60_000
};

export default defineConfig({
	testDir: './tests',
	fullyParallel: false,
	workers: 1,
	timeout: 45_000,
	expect: { timeout: 10_000 },
	reporter: [['list'], ['html', { open: 'never' }]],
	outputDir: '.test-results',
	use: {
		channel: 'chrome',
		viewport: { width: 1440, height: 900 },
		launchOptions: { args: ['--enable-unsafe-swiftshader'] },
		trace: 'retain-on-failure'
	},
	projects:
		external || devOnly
			? [{ name: external ? 'external' : 'dev', use: { baseURL: external || DEV_URL } }]
			: [
					{ name: 'build', use: { baseURL: BUILD_URL }, grepInvert: /@dev-source/ },
					{ name: 'dev-source', use: { baseURL: DEV_URL }, grep: /@dev-source/ }
				],
	webServer: external ? undefined : devOnly ? devServer : [buildServer, devServer]
});
