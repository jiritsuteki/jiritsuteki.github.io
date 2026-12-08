<script lang="ts">
	import AudioControls from '$lib/components/audio/AudioControls.svelte';
	import ProjectsLink from '$lib/components/projects/ProjectsLink.svelte';

	interface Props {
		ready: boolean;
		/** Underworld: a soft scrim keeps the bar legible over scrolling content. */
		scrim: boolean;
	}

	let { ready, scrim }: Props = $props();
</script>

<!-- Outside <main>: its pre-ready transform/blur would otherwise re-anchor this fixed bar. -->
<header class="top-nav" class:ready class:scrim data-home-header inert={!ready}>
	<span class="nav-mark" aria-hidden="true">✦ ｡˚ ⋆ ☾ ⋆ ˚｡ ✦</span>
	<nav class="nav-actions" aria-label="Primary">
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
	@media (max-width: 380px) {
		.nav-mark {
			display: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.top-nav,
		.top-nav::before {
			transition: none;
		}
	}
</style>
