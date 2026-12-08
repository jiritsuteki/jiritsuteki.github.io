<script lang="ts">
	interface Props {
		visible: boolean;
		/** Rise-gesture progress 0..1, drawn as a ring so the switch never surprises. */
		progress: number;
		onrise: () => void;
	}

	let { visible, progress, onrise }: Props = $props();
	const CIRCUMFERENCE = 2 * Math.PI * 15;
</script>

<button
	type="button"
	class="surface-return"
	class:visible
	class:pulling={progress > 0}
	data-surface-return
	data-pull={progress.toFixed(2)}
	aria-label="Return to the Surface"
	inert={!visible}
	onclick={onrise}
>
	<span class="pull-ring" aria-hidden="true">
		<svg viewBox="0 0 36 36" width="30" height="30">
			<circle class="track" cx="18" cy="18" r="15" />
			<circle
				class="progress"
				cx="18"
				cy="18"
				r="15"
				stroke-dasharray={CIRCUMFERENCE}
				stroke-dashoffset={CIRCUMFERENCE * (1 - progress)}
			/>
		</svg>
		<svg class="arrow" viewBox="0 0 24 24" width="14" height="14" fill="none">
			<path d="M12 19V5m-6 6 6-6 6 6" stroke="currentColor" stroke-width="1.7" />
		</svg>
	</span>
	<span class="label">Surface</span>
</button>

<style>
	.surface-return {
		position: fixed;
		right: max(24px, env(safe-area-inset-right));
		bottom: max(24px, env(safe-area-inset-bottom));
		z-index: 30;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 5px 14px 5px 5px;
		border: 1px solid rgb(255 255 255 / 22%);
		border-radius: 999px;
		background: rgb(6 6 9 / 72%);
		color: rgb(255 255 255 / 88%);
		font: inherit;
		font-size: 0.82rem;
		letter-spacing: 0.02em;
		cursor: pointer;
		opacity: 0;
		visibility: hidden;
		transition:
			opacity 300ms ease,
			visibility 0s linear 300ms,
			border-color 180ms ease,
			background 180ms ease;
	}
	.surface-return.visible {
		opacity: 1;
		visibility: visible;
		transition:
			opacity 400ms ease 200ms,
			visibility 0s,
			border-color 180ms ease,
			background 180ms ease;
	}
	.surface-return:hover,
	.surface-return.pulling {
		border-color: rgb(255 255 255 / 50%);
		background: rgb(20 20 26 / 85%);
	}
	.surface-return:focus-visible {
		outline: 2px solid #eeedf2;
		outline-offset: 4px;
	}
	.pull-ring {
		position: relative;
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
	}
	.pull-ring svg:first-child {
		position: absolute;
		inset: 0;
		transform: rotate(-90deg);
	}
	circle {
		fill: none;
		stroke-width: 1.5;
	}
	.track {
		stroke: rgb(255 255 255 / 18%);
	}
	.progress {
		stroke: #fff;
		stroke-linecap: round;
		transition: stroke-dashoffset 120ms linear;
	}
	@media (prefers-reduced-motion: reduce) {
		.surface-return,
		.surface-return.visible,
		.progress {
			transition: none;
		}
	}
</style>
