<script lang="ts">
	import AudioControls from '$lib/components/audio/AudioControls.svelte';
	import ProjectsLink from '$lib/components/projects/ProjectsLink.svelte';

	/** The Underworld content panel's open/close button. */
	interface PanelToggle {
		/** Settled Underworld only. */
		visible: boolean;
		expanded: boolean;
		/** One quiet pulse on the first arrival (never under reduced motion). */
		attention: boolean;
		/** Id of the panel element. */
		controls: string;
		ontoggle: () => void;
		onattentionend: () => void;
	}

	interface Props {
		ready: boolean;
		/** Underworld: a soft scrim keeps the bar legible over the world and the panel. */
		scrim: boolean;
		panel?: PanelToggle;
	}

	let { ready, scrim, panel }: Props = $props();
</script>

<!-- Outside <main>: its pre-ready transform/blur would otherwise re-anchor this fixed bar. -->
<header class="top-nav" class:ready class:scrim data-home-header inert={!ready}>
	<span class="nav-mark" aria-hidden="true">✦ ｡˚ ⋆ ☾ ⋆ ˚｡ ✦</span>
	<nav class="nav-actions" aria-label="Primary">
		{#if panel}
			<button
				type="button"
				id="home-panel-toggle"
				class="panel-toggle"
				class:panel-toggle-shown={panel.visible}
				class:panel-toggle-pulse={panel.visible && panel.attention}
				data-panel-toggle
				aria-expanded={panel.expanded}
				aria-controls={panel.controls}
				inert={!panel.visible}
				onclick={panel.ontoggle}
				onanimationend={panel.onattentionend}
			>
				<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none">
					<rect
						x="3.5"
						y="4.5"
						width="17"
						height="15"
						rx="2.5"
						stroke="currentColor"
						stroke-width="1.5"
					/>
					<path d="M14.5 4.5v15" stroke="currentColor" stroke-width="1.5" />
				</svg>
				Profile
			</button>
		{/if}
		<ProjectsLink label="Projects" class="nav-projects" />
		<div class="home-audio"><AudioControls /></div>
	</nav>
</header>

<style>
	.top-nav {
		position: fixed;
		inset: 0 0 auto;
		z-index: 30;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: max(22px, env(safe-area-inset-top)) max(32px, env(safe-area-inset-right)) 18px
			max(32px, env(safe-area-inset-left));
		opacity: 0;
		transition: opacity 600ms ease 200ms;
	}
	.top-nav::before {
		content: '';
		position: absolute;
		inset: 0 0 -24px;
		z-index: -1;
		background: linear-gradient(to bottom, rgb(0 0 0 / 70%), rgb(0 0 0 / 0%));
		opacity: 0;
		transition: opacity 400ms ease;
		pointer-events: none;
	}
	.top-nav.scrim::before {
		opacity: 1;
	}
	.top-nav.ready {
		opacity: 1;
	}
	.nav-mark {
		color: rgb(255 255 255 / 55%);
		font-size: 14px;
		letter-spacing: 0.08em;
		white-space: nowrap;
	}
	.nav-actions {
		display: flex;
		align-items: center;
		gap: 14px;
		/* Stays right when the mark is hidden: the volume panel opens leftward from here. */
		margin-left: auto;
	}
	.nav-actions :global(.nav-projects) {
		margin-top: 0;
		gap: 0.55rem;
		padding: 0.5rem 0.85rem;
		border-radius: 999px;
		background: rgb(5 5 7 / 35%);
		font-size: 0.82rem;
	}
	.panel-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.85rem;
		border: 1px solid rgb(255 255 255 / 20%);
		border-radius: 999px;
		background: rgb(5 5 7 / 35%);
		color: inherit;
		font: inherit;
		font-size: 0.82rem;
		line-height: 1.2;
		white-space: nowrap;
		cursor: pointer;
		opacity: 0;
		visibility: hidden;
		transition:
			opacity 250ms ease,
			visibility 0s linear 250ms,
			border-color 180ms ease,
			background 180ms ease;
	}
	.panel-toggle-shown {
		opacity: 1;
		visibility: visible;
		transition:
			opacity 400ms ease 150ms,
			visibility 0s,
			border-color 180ms ease,
			background 180ms ease;
	}
	.panel-toggle:hover,
	.panel-toggle[aria-expanded='true'] {
		border-color: rgb(255 255 255 / 45%);
		background: rgb(20 20 26 / 70%);
	}
	.panel-toggle:focus-visible {
		outline: 2px solid #eeedf2;
		outline-offset: 3px;
	}
	/* First arrival only: one soft glow, then never again this session. */
	.panel-toggle-pulse {
		animation: panel-toggle-pulse 1400ms ease-out 700ms 1 both;
	}
	@keyframes panel-toggle-pulse {
		0% {
			box-shadow: 0 0 0 0 rgb(255 255 255 / 0%);
		}
		35% {
			border-color: rgb(255 255 255 / 70%);
			box-shadow: 0 0 0 5px rgb(255 255 255 / 14%);
		}
		100% {
			box-shadow: 0 0 0 10px rgb(255 255 255 / 0%);
		}
	}
	@media (max-width: 600px) {
		.top-nav {
			padding: max(18px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) 14px
				max(16px, env(safe-area-inset-left));
		}
		.nav-mark {
			font-size: 12px;
		}
		.nav-actions {
			gap: 10px;
		}
	}
	/* Room for Profile, Projects and the audio controls. */
	@media (max-width: 440px) {
		.nav-mark {
			display: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.top-nav,
		.top-nav::before,
		.panel-toggle,
		.panel-toggle-shown {
			transition: none;
		}
		.panel-toggle-pulse {
			animation: none;
		}
	}
</style>
