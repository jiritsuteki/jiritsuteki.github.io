<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { page } from '$app/state';
	import Footer from '$lib/components/Footer.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import Showcase from '$lib/components/sections/Showcase.svelte';
	import TopNav from '$lib/components/TopNav.svelte';
	import HomeScene from '$lib/components/scene/HomeScene.svelte';
	import ProfilePanel from '$lib/components/scene/ProfilePanel.svelte';
	import SurfaceOverlay from '$lib/components/scene/SurfaceOverlay.svelte';
	import WorldHint from '$lib/components/scene/WorldHint.svelte';
	import SurfaceReturn from '$lib/components/scene/SurfaceReturn.svelte';
	import LocationMap from '$lib/components/icons/LocationMap.svelte';
	import AvailabilityChartLine from '$lib/components/icons/AvailabilityChartLine.svelte';
	import { enterHome, leaveHome, playSceneSfx } from '$lib/audio/manager';
	import { CONTACT } from '$lib';
	import type { HomeSceneController, SceneStatus } from '$lib/scene/home-scene';
	import { HomeLayerState } from '$lib/scene/layer-state.svelte';
	import { createSnapInput } from '$lib/scene/snap-input';

	const PANEL_ID = 'home-panel';
	const TOGGLE_ID = 'home-panel-toggle';

	let ready = $state(false);
	let mounted = $state(false);
	let reducedMotion = $state(false);
	let sceneStatus = $state<SceneStatus | 'loading'>('loading');
	let controller: HomeSceneController | null = null;
	const layers = new HomeLayerState(
		{
			transition: (to, timing) => {
				// No canvas (no WebGL, lost context, failed layer): the layer state fades in CSS.
				if (!controller || sceneStatus === 'fallback') return undefined;
				return controller.transition(to, timing);
			},
			show: (layer) => controller?.show(layer),
			ready: (layer) => controller?.preload(layer),
			sound: () => playSceneSfx('swoop'),
			settled: async (layer) => {
				// The pressed control just became inert; keep keyboard focus somewhere sensible.
				// Wait for the DOM update first: focus() on a still-inert element does nothing.
				await tick();
				const lost = !document.activeElement || document.activeElement === document.body;
				const stranded = document.activeElement?.closest('[inert], [data-surface-return]');
				if (!lost && !stranded) return;
				// Underworld: the panel toggle (the heading is hidden while the panel is closed).
				const target =
					layer === 'surface'
						? document.querySelector<HTMLElement>('.dive-button')
						: document.getElementById(forced ? 'home-name' : TOGGLE_ID);
				target?.focus({ preventScroll: true });
			}
		},
		() => reducedMotion
	);
	const underworld = $derived(layers.layer === 'underworld');
	// No WebGL (or the Underworld failed to build): nothing to look at but the content, so the
	// panel stays open in the Underworld and cannot be closed.
	const forced = $derived(sceneStatus === 'fallback');
	const panelOpen = $derived(underworld && (layers.panelOpen || forced));

	// Phase 3A: the valley takes keys and taps only while resting there with the panel closed.
	let worldLive = $state(true);
	const worldInput = $derived(ready && underworld && layers.idle && !panelOpen);
	$effect(() => {
		const on = worldInput;
		untrack(() => {
			controller?.setWorldInput(on);
			worldLive = controller?.live ?? true;
		});
	});

	function sceneReady(next: HomeSceneController | null) {
		controller = next;
		if (!next) return;
		next.setWorldInput(worldInput);
		// Fetch the Underworld chunk once the browser is idle, not on the first paint.
		const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1500));
		idle(() => {
			if (controller === next) void next.preload('underworld');
		});
	}

	function togglePanel() {
		if (layers.panelOpen) layers.setPanel(false);
		else layers.openPanel();
	}

	// Browser Back/Forward over the shallow Underworld entry.
	$effect(() => {
		void page.state.layer;
		untrack(() => layers.reconcile());
	});

	onMount(() => {
		enterHome();
		const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
		const syncMotion = () => (reducedMotion = motion.matches);
		syncMotion();
		motion.addEventListener('change', syncMotion);
		layers.start();
		mounted = true;
		const root = document.documentElement;
		root.setAttribute('data-home-scene', '');
		// Home never scrolls the document, in any layer: the panel scrolls inside itself.
		root.setAttribute('data-scene-lock', '');
		const stopInput = createSnapInput({
			layer: () => layers.layer,
			enabled: () => ready && layers.idle,
			onDive: () => layers.requestDive(),
			onRise: () => layers.requestRise(),
			onZoom: (deltaY) => controller?.zoom(deltaY)
		});
		return () => {
			stopInput();
			layers.dispose();
			motion.removeEventListener('change', syncMotion);
			root.removeAttribute('data-home-scene');
			root.removeAttribute('data-scene-lock');
			leaveHome();
		};
	});
</script>

<svelte:head>
	<!-- Without JS there is no loader, scene or layer switch: the content is a static open panel. -->
	<noscript>
		<style>
			.loader-screen,
			.surface-overlay,
			[data-surface-return],
			[data-home-header] {
				display: none !important;
			}
			/* Scroll-reveal blocks render with their hidden initial style. */
			[data-panel] .showcase-stack > div {
				opacity: 1 !important;
				transform: none !important;
			}
		</style>
	</noscript>
</svelte:head>

<Loading oncomplete={() => (ready = true)} />

<!-- Scene, overlay and controls sit outside <main> (the panel): its own transform would
     re-anchor fixed descendants. -->
<HomeScene
	layer={layers.layer}
	initialLayer={() => (layers.layer === 'underworld' ? 'underworld' : 'surface')}
	revealed={ready}
	visible={layers.sceneVisible}
	fade={layers.sceneFade}
	hold={layers.sceneHold}
	{reducedMotion}
	oncontroller={sceneReady}
	onstatus={(status) => (sceneStatus = status)}
/>
<TopNav
	{ready}
	scrim={underworld}
	panel={{
		visible: ready && underworld && !forced,
		expanded: panelOpen,
		attention: layers.attention,
		controls: PANEL_ID,
		ontoggle: togglePanel,
		onattentionend: () => (layers.attention = false)
	}}
/>
<SurfaceOverlay layer={layers.layer} revealed={ready} ondive={() => layers.requestDive()} />
<SurfaceReturn
	visible={ready && underworld}
	progress={layers.pull}
	onrise={() => layers.requestRise()}
/>

<WorldHint visible={worldInput && !forced} live={worldLive} />

<ProfilePanel
	id={PANEL_ID}
	live={mounted}
	open={panelOpen}
	closable={!forced}
	{ready}
	{reducedMotion}
	request={layers.panelRequest}
	toggleId={TOGGLE_ID}
	headingId="home-name"
	onclose={() => layers.setPanel(false)}
	data-home-ready={ready}
	data-home-layer={layers.layer}
>
	<section class="home-hero" data-home-hero aria-labelledby="home-name">
		<div class="home-profile" data-home-profile>
			<h1 id="home-name" tabindex="-1">Ozerk</h1>
			<div class="social-links">
				{#if CONTACT.github}
					<a
						href={CONTACT.github}
						aria-label="GitHub"
						target="_blank"
						rel="external noopener noreferrer"><i class="ri-github-fill" aria-hidden="true"></i></a
					>
				{:else}
					<span
						class="social-placeholder"
						title="GitHub link coming soon"
						aria-label="GitHub link not set"><i class="ri-github-fill" aria-hidden="true"></i></span
					>
				{/if}
				{#if CONTACT.discord}
					<a
						href={CONTACT.discord}
						aria-label="Discord"
						target="_blank"
						rel="external noopener noreferrer"><i class="ri-discord-fill" aria-hidden="true"></i></a
					>
				{:else}
					<span
						class="social-placeholder"
						title="Discord link coming soon"
						aria-label="Discord link not set"
						><i class="ri-discord-fill" aria-hidden="true"></i></span
					>
				{/if}
				{#if CONTACT.email}
					<a href={'mailto:' + CONTACT.email} aria-label="Email"
						><i class="ri-mail-line" aria-hidden="true"></i></a
					>
				{:else}
					<span
						class="social-placeholder"
						title="Email link coming soon"
						aria-label="Email link not set"><i class="ri-mail-line" aria-hidden="true"></i></span
					>
				{/if}
			</div>
			<p class="biography">
				Hello, I'm an eighteen-year-old developer who enjoys exploring different areas of
				programming.
			</p>

			<div class="profile-details">
				<button
					type="button"
					class="profile-detail icon-trigger"
					aria-label="Location: Ankara, Türkiye"
				>
					<span class="detail-label"><LocationMap /> Location</span>
					<span class="detail-value">Ankara, Türkiye</span>
				</button>
				<button
					type="button"
					class="profile-detail icon-trigger"
					aria-label="Availabilities: Open to learning and interesting opportunities"
				>
					<span class="detail-label"><AvailabilityChartLine /> Availabilities</span>
					<span class="detail-value availability-value">
						<span class="availability-indicator" aria-hidden="true"
							><span class="status-ping"></span><span class="status-dot"></span></span
						>
						Open to learning and interesting opportunities
					</span>
				</button>
			</div>
		</div>
	</section>

	<Showcase />
	<Footer />
</ProfilePanel>

<style>
	/* Focus lands here when the panel opens; the heading itself needs no ring. */
	#home-name:focus {
		outline: none;
	}
	.home-hero {
		position: relative;
		display: grid;
		place-items: center;
		padding: 56px 28px 64px;
	}
	/* Showcase and footer read as panel sections, not full-screen page sections. */
	.home-hero ~ :global(section) {
		min-height: 0;
		margin-top: 0;
		padding: 8px 28px 24px;
	}
	.home-hero ~ :global(section .showcase-stack) {
		gap: 64px;
	}
	.home-hero ~ :global(footer) {
		padding: 24px 28px 32px;
		font-size: 14px;
	}
	.home-profile {
		width: min(100%, 560px);
		text-align: center;
	}
	h1 {
		font-size: 40px;
		line-height: 1.2;
		font-weight: 400;
		letter-spacing: -0.025em;
		text-shadow: 0 0 12px rgb(255 255 255 / 45%);
	}
	.social-links {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 14px;
		margin: 18px 0 26px;
		font-size: 21px;
		line-height: 1;
	}
	.social-links a {
		opacity: 0.85;
		transition: opacity 150ms ease;
	}
	.social-links a:hover {
		opacity: 1;
	}
	.social-placeholder {
		opacity: 0.5;
	}
	.biography {
		max-width: 390px;
		margin: 0 auto;
		font-size: 16px;
		line-height: 1.75;
		color: rgb(255 255 255 / 88%);
	}
	.profile-details {
		display: grid;
		grid-template-columns: 0.85fr 1.15fr;
		gap: 22px;
		margin-top: 35px;
	}
	.profile-detail {
		display: flex;
		width: 100%;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 5px 6px;
		border: 0;
		border-radius: 6px;
		background: none;
		color: inherit;
		font: inherit;
		text-align: center;
		cursor: default;
	}
	.detail-label {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		font-size: 13px;
		color: rgb(255 255 255 / 70%);
	}
	.detail-value {
		font-size: 18px;
		line-height: 1.45;
	}
	.availability-value {
		max-width: 275px;
	}
	.availability-indicator {
		position: relative;
		display: inline-flex;
		width: 10px;
		height: 10px;
		margin-right: 6px;
	}
	.status-ping,
	.status-dot {
		position: absolute;
		inset: 0;
		display: inline-flex;
		border-radius: 50%;
		background: #22c55e;
	}
	.status-ping {
		animation: availability-ping 1s cubic-bezier(0, 0, 0.2, 1) infinite;
	}
	.social-links a:focus-visible,
	.profile-detail:focus-visible {
		outline: 2px solid #eeedf2;
		outline-offset: 6px;
	}
	@keyframes availability-ping {
		75%,
		100% {
			transform: scale(2);
			opacity: 0;
		}
	}
	@media (max-width: 600px) {
		.home-hero {
			padding: 48px 22px 56px;
		}
		.home-hero ~ :global(section),
		.home-hero ~ :global(footer) {
			padding-right: 22px;
			padding-left: 22px;
		}
		.home-profile {
			max-width: 390px;
		}
		.profile-details {
			grid-template-columns: 1fr;
			gap: 19px;
			margin-top: 28px;
		}
		.biography {
			font-size: 15px;
			max-width: 340px;
		}
		h1 {
			font-size: 36px;
		}
		.detail-value {
			font-size: 17px;
		}
	}
	@media (max-height: 650px) {
		.home-hero {
			padding-top: 40px;
			padding-bottom: 40px;
		}
		.biography {
			font-size: 14px;
		}
		.social-links {
			margin-top: 14px;
			margin-bottom: 20px;
		}
		.profile-details {
			margin-top: 22px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.status-ping {
			animation: none;
			opacity: 0;
		}
		.social-links a {
			transition: none;
		}
	}
</style>
