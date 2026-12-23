<script lang="ts">
	interface Props {
		/** The visitor stands in the world and may move. */
		visible: boolean;
		/** False: only a film of the world is shown. */
		live: boolean;
	}

	let { visible, live }: Props = $props();
	/** Long enough to read twice; it does not come back once it was used up. */
	const STAY = 14000;
	let used = $state(false);
	const touch =
		typeof window !== 'undefined' && window.matchMedia('(hover: none), (pointer: coarse)').matches;

	$effect(() => {
		if (!visible || used) return;
		const timer = window.setTimeout(() => (used = true), STAY);
		return () => window.clearTimeout(timer);
	});
</script>

<p class="world-hint" class:shown={visible && !used} data-world-hint aria-hidden={!visible || used}>
	{#if !live}
		This place is a recording here. To walk in it, open the site in Chrome or Edge.
	{:else if touch}
		<span>Hold to walk</span><span>Drag to look</span><span>Double-tap to sit, and wait</span>
	{:else}
		<span><kbd>W A S D</kbd> or hold to walk</span><span><kbd>Shift</kbd> run</span><span
			><kbd>Drag</kbd> look</span
		><span><kbd>C</kbd> sit down, and wait</span>
	{/if}
</p>

<style>
	.world-hint {
		position: fixed;
		z-index: 5;
		right: 0;
		bottom: max(28px, env(safe-area-inset-bottom));
		left: 0;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 6px 22px;
		width: min(92vw, 640px);
		margin: 0 auto;
		font-size: 13px;
		line-height: 1.5;
		text-align: center;
		color: rgb(255 255 255 / 78%);
		text-shadow:
			0 0 4px #000,
			0 0 14px #000;
		pointer-events: none;
		opacity: 0;
		transition: opacity 1.4s ease;
	}
	.world-hint.shown {
		opacity: 1;
		transition-delay: 1.2s;
	}
	kbd {
		font: inherit;
		color: #fff;
	}
	/* Above the Surface button instead of beside it. */
	@media (max-width: 1000px) {
		.world-hint {
			bottom: calc(max(24px, env(safe-area-inset-bottom)) + 62px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.world-hint {
			transition-duration: 200ms;
		}
	}
</style>
