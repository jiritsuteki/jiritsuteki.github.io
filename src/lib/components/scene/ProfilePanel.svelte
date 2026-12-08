<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import type { PanelRequest } from '$lib/scene/layer-state.svelte';
	import { TIMING } from '$lib/scene/timing';

	interface Props {
		id: string;
		/** JS has taken over. Before that (SSR, no JS) the panel is a plain, open, static page. */
		live: boolean;
		/** Effective state: the panel is on screen. */
		open: boolean;
		/** False while the panel is forced open (no WebGL): no close button, Esc does nothing. */
		closable: boolean;
		/** The loader has finished; the content may take focus. */
		ready: boolean;
		reducedMotion: boolean;
		/** Latest open request (Phase 4 stops: scroll to a section). */
		request: PanelRequest | null;
		/** Focus returns here when the panel is closed from inside. */
		toggleId: string;
		/** Focus moves here when the panel is opened on request. */
		headingId: string;
		onclose: () => void;
		children: Snippet;
		[attribute: `data-${string}`]: unknown;
	}

	let {
		id,
		live,
		open,
		closable,
		ready,
		reducedMotion,
		request,
		toggleId,
		headingId,
		onclose,
		children,
		...rest
	}: Props = $props();
	let panel: HTMLElement;
	// Slide/fade only after the first painted state, so a restored state never animates in.
	let animated = $state(false);
	let handled = 0;
	const shown = $derived(!live || open);

	function focusById(target: string) {
		document.getElementById(target)?.focus({ preventScroll: true });
	}

	async function close() {
		if (!closable) return;
		onclose();
		await tick();
		focusById(toggleId);
	}

	function onKey(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented || !live || !open || !closable) return;
		// The volume control closes itself on Escape; leave that one alone.
		if (event.target instanceof Element && event.target.closest('.audio-controls')) return;
		void close();
	}

	/** Scrolls the panel (never the document) so `#sectionId` sits at its top. */
	function scrollToSection(sectionId: string) {
		const target = document.getElementById(sectionId);
		if (!target || !panel.contains(target)) return;
		const top =
			target.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
		panel.scrollTo({ top: Math.max(0, top - 24), behavior: reducedMotion ? 'auto' : 'smooth' });
	}

	$effect(() => {
		const next = request;
		if (!next || !open || !ready || next.seq === handled) return;
		handled = next.seq;
		void tick().then(() => {
			if (next.section) scrollToSection(next.section);
			if (next.focus) focusById(headingId);
		});
	});

	onMount(() => {
		let frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => (animated = true));
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

<svelte:window onkeydown={onKey} />

<!-- The panel is <main> itself (h1, ids and SEO unchanged). No fixed descendants: the panel's
     own transform would re-anchor them. -->
<main
	{...rest}
	{id}
	bind:this={panel}
	class="home-main"
	class:panel-live={live}
	class:panel-animated={live && animated}
	data-panel={shown ? 'open' : 'closed'}
	inert={live && (!ready || !open)}
	aria-busy={live && !ready}
	style:--panel-ms={`${TIMING.panel}ms`}
	style:--panel-reduced-ms={`${TIMING.panelReduced}ms`}
>
	{#if live && closable}
		<div class="panel-bar">
			<button type="button" class="panel-close" aria-label="Close profile" onclick={close}>
				<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none">
					<path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="1.7" />
				</svg>
			</button>
		</div>
	{/if}
	{@render children()}
</main>

<style>
	/* Right drawer on desktop, full-height bottom sheet on mobile; the content scrolls inside. */
	.home-main {
		position: fixed;
		z-index: 25;
		overflow-x: hidden;
		overflow-y: auto;
		overscroll-behavior: contain;
		border: 1px solid rgb(255 255 255 / 10%);
		background: rgb(7 9 13 / 90%);
		box-shadow: 0 24px 60px rgb(0 0 0 / 45%);
		scrollbar-width: thin;
		scrollbar-color: rgb(255 255 255 / 22%) transparent;
	}
	@media (min-width: 768px) {
		/* Clear of the top bar (toggle) and the ↑ Surface button; the world stays visible left. */
		.home-main {
			top: 88px;
			right: max(24px, env(safe-area-inset-right));
			bottom: 88px;
			width: min(480px, calc(100vw - 48px));
			border-radius: 18px;
		}
		.panel-live[data-panel='closed'] {
			transform: translateX(calc(100% + 48px));
		}
	}
	@media (max-width: 767.98px) {
		.home-main {
			top: max(72px, calc(env(safe-area-inset-top) + 60px));
			right: 0;
			bottom: 0;
			left: 0;
			border-bottom: 0;
			border-radius: 18px 18px 0 0;
			/* The ↑ Surface button floats over the sheet's bottom corner. */
			padding-bottom: max(88px, calc(env(safe-area-inset-bottom) + 76px));
		}
		.panel-live[data-panel='closed'] {
			transform: translateY(calc(100% + 24px));
		}
	}
	.panel-live[data-panel='closed'] {
		visibility: hidden;
	}
	.panel-animated {
		transition:
			transform var(--panel-ms) cubic-bezier(0.2, 0.7, 0.2, 1),
			visibility 0s;
	}
	.panel-animated[data-panel='closed'] {
		transition:
			transform var(--panel-ms) cubic-bezier(0.4, 0, 0.6, 1),
			visibility 0s linear var(--panel-ms);
	}
	.panel-bar {
		position: sticky;
		top: 0;
		z-index: 1;
		display: flex;
		justify-content: flex-end;
		height: 0;
	}
	.panel-close {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		margin: 14px 14px 0 0;
		border: 1px solid rgb(255 255 255 / 18%);
		border-radius: 999px;
		background: rgb(7 9 13 / 80%);
		color: rgb(255 255 255 / 85%);
		cursor: pointer;
		transition:
			border-color 180ms ease,
			background 180ms ease;
	}
	.panel-close:hover {
		border-color: rgb(255 255 255 / 45%);
		background: rgb(20 22 28 / 90%);
	}
	.panel-close:focus-visible {
		outline: 2px solid #eeedf2;
		outline-offset: 3px;
	}
	@media (prefers-reduced-motion: reduce) {
		/* No slide: a short opacity change only. */
		.panel-live[data-panel='closed'] {
			transform: none;
			opacity: 0;
		}
		.panel-animated[data-panel='closed'] {
			transition:
				opacity var(--panel-reduced-ms) ease,
				visibility 0s linear var(--panel-reduced-ms);
		}
		.panel-animated[data-panel='open'] {
			transition:
				opacity var(--panel-reduced-ms) ease,
				visibility 0s;
		}
		.panel-close {
			transition: none;
		}
	}
</style>
