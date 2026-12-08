<script lang="ts">
	import { onMount } from 'svelte';
	// Self-hosted from @fontsource/unbounded (Latin subset, weight 800); Vite emits it with the
	// app assets, so it follows the configured base path. Used only for this title.
	import unboundedUrl from '@fontsource/unbounded/files/unbounded-latin-800-normal.woff2?url';
	import type { HomeLayer } from '$lib/scene/layer-state.svelte';

	interface Props {
		layer: HomeLayer;
		revealed: boolean;
		ondive: () => void;
	}

	let { layer, revealed, ondive }: Props = $props();
	let fontReady = $state(false);

	onMount(() => {
		let settled = false;
		const show = () => {
			if (settled) return;
			settled = true;
			fontReady = true;
		};
		// Keep the title hidden (≤ 800 ms) instead of flashing a fallback face, then fade it in.
		const timer = window.setTimeout(show, 800);
		try {
			// fonts.check() is true when no Unbounded face is registered at all, so look for a
			// loaded face instead (a return visit within the page session reuses it).
			const loaded = [...document.fonts].some(
				(face) => face.family.replace(/"/g, '') === 'Unbounded' && face.status === 'loaded'
			);
			if (loaded) show();
			else {
				const face = new FontFace('Unbounded', `url(${unboundedUrl}) format('woff2')`, {
					weight: '800',
					style: 'normal',
					display: 'block'
				});
				face.load().then((loaded) => {
					document.fonts.add(loaded);
					show();
				}, show);
			}
		} catch {
			show();
		}
		return () => window.clearTimeout(timer);
	});
</script>

<div
	class="surface-overlay"
	class:revealed
	data-surface-overlay
	data-phase={layer}
	inert={!revealed || layer !== 'surface'}
>
	<div class="surface-hero">
		<h1 class="surface-title" class:font-pending={!fontReady} id="surface-title">Ozerk</h1>
		<p class="surface-subtitle">A little space for the things I'm curious about.</p>
		<button type="button" class="dive-button" aria-label="Dive into the portfolio" onclick={ondive}>
			<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none">
				<path d="M12 5v14m-6-6 6 6 6-6" stroke="currentColor" stroke-width="1.6" />
			</svg>
		</button>
	</div>
</div>

<style>
	.surface-overlay {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: grid;
		justify-items: center;
		align-content: start;
		padding: 0 20px;
		pointer-events: none;
	}
	.surface-overlay[data-phase='underworld'] {
		visibility: hidden;
	}
	.surface-hero {
		position: relative;
		display: grid;
		justify-items: center;
		margin-top: clamp(150px, 31svh, 330px);
		text-align: center;
	}
	/* A soft night pool under the subtitle and button keeps them legible over bright petals. */
	.surface-hero::after {
		content: '';
		position: absolute;
		inset: 50% -18% -22%;
		z-index: -1;
		background: radial-gradient(
			closest-side,
			rgb(3 3 5 / 88%),
			rgb(3 3 5 / 55%) 55%,
			rgb(3 3 5 / 0%)
		);
		opacity: 0;
		transition: opacity 700ms ease 250ms;
	}
	.revealed .surface-hero::after {
		opacity: 1;
	}
	.surface-overlay[data-phase='diving'] .surface-hero::after,
	.surface-overlay[data-phase='underworld'] .surface-hero::after {
		opacity: 0;
		transition: opacity 250ms ease-in;
	}
	.surface-title {
		margin: 0;
		font-family: 'Unbounded', 'Arial Black', 'Helvetica Neue', sans-serif;
		font-size: clamp(3.6rem, 19vw, 13rem);
		font-weight: 800;
		line-height: 0.95;
		letter-spacing: -0.045em;
		/* Pale metal: bright crown, a cool dip, a lit lower edge; stacked shadows fake depth. */
		background: linear-gradient(
			180deg,
			#ffffff 0%,
			#f1f1f5 34%,
			#b4b4be 58%,
			#d9d9e0 78%,
			#ffffff 100%
		);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		filter: drop-shadow(0 1px 0 #8d8d97) drop-shadow(0 2px 0 #5c5c66) drop-shadow(0 3px 0 #3a3a42)
			drop-shadow(0 14px 22px rgb(0 0 0 / 70%));
		opacity: 0.2;
		transition:
			opacity 900ms ease,
			transform 600ms cubic-bezier(0.2, 0.7, 0.2, 1);
	}
	.revealed .surface-title {
		opacity: 1;
	}
	.surface-overlay .surface-title.font-pending {
		opacity: 0;
		transition: none;
	}
	.surface-subtitle {
		max-width: 36ch;
		margin: clamp(14px, 2.6svh, 26px) 0 0;
		color: rgb(255 255 255 / 72%);
		font-size: clamp(0.88rem, 1.4vw, 1rem);
		line-height: 1.6;
		text-shadow:
			0 0 2px rgb(0 0 0 / 90%),
			0 1px 14px rgb(0 0 0 / 95%),
			0 0 28px rgb(0 0 0 / 80%);
		opacity: 0;
		transition: opacity 700ms ease 250ms;
	}
	.dive-button {
		display: grid;
		place-items: center;
		width: 52px;
		height: 52px;
		margin-top: clamp(18px, 3.4svh, 34px);
		border: 1px solid rgb(255 255 255 / 45%);
		border-radius: 50%;
		background: rgb(5 5 7 / 35%);
		color: #fff;
		cursor: pointer;
		pointer-events: auto;
		opacity: 0;
		transition:
			opacity 700ms ease 400ms,
			background 180ms ease,
			border-color 180ms ease;
	}
	.dive-button svg {
		animation: dive-hint 2.4s ease-in-out infinite;
	}
	.dive-button:hover {
		border-color: rgb(255 255 255 / 80%);
		background: rgb(255 255 255 / 10%);
	}
	.dive-button:focus-visible {
		outline: 2px solid #eeedf2;
		outline-offset: 5px;
	}
	.revealed .surface-subtitle,
	.revealed .dive-button {
		opacity: 1;
	}

	/* Dive: the title grows ~1.1× and slides up as it fades (0–0.4 s). */
	.surface-overlay[data-phase='diving'] .surface-title,
	.surface-overlay[data-phase='underworld'] .surface-title {
		opacity: 0;
		transform: translateY(-7svh) scale(1.1);
		transition:
			opacity 400ms ease-in,
			transform 400ms ease-in;
	}
	.surface-overlay[data-phase='diving'] .surface-subtitle,
	.surface-overlay[data-phase='diving'] .dive-button,
	.surface-overlay[data-phase='underworld'] .surface-subtitle,
	.surface-overlay[data-phase='underworld'] .dive-button {
		opacity: 0;
		transition: opacity 250ms ease-in;
	}
	/* Rise: the same motion played back once the meadow is back on screen. */
	.surface-overlay[data-phase='rising'] .surface-title {
		transition:
			opacity 500ms ease 450ms,
			transform 650ms cubic-bezier(0.2, 0.7, 0.2, 1) 350ms;
	}

	@keyframes dive-hint {
		0%,
		100% {
			transform: translateY(-2px);
		}
		50% {
			transform: translateY(3px);
		}
	}
	@media (max-width: 600px) {
		.surface-hero {
			margin-top: clamp(170px, 34svh, 300px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.surface-title,
		.surface-subtitle,
		.dive-button {
			transition-duration: 200ms !important;
			transition-delay: 0ms !important;
		}
		.surface-overlay[data-phase] .surface-title {
			transform: none;
		}
		.dive-button svg {
			animation: none;
		}
	}
</style>
