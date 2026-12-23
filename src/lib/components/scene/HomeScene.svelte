<script lang="ts">
	import { onMount } from 'svelte';
	import type { HomeSceneController, LayerId, SceneStatus } from '$lib/scene/home-scene';
	import type { HomeLayer } from '$lib/scene/layer-state.svelte';

	interface Props {
		layer: HomeLayer;
		/** Read when the scene starts, after the page restored the layer the visitor left. */
		initialLayer: () => LayerId;
		/** The page has revealed (loader done); the scene may fade in. */
		revealed: boolean;
		visible: boolean;
		fade: number;
		/** A late transition: the CSS fallback covers the canvas until the layer is drawn. */
		hold?: boolean;
		reducedMotion: boolean;
		oncontroller?: (controller: HomeSceneController | null) => void;
		/** Reports the scene status upward ('fallback' = no WebGL, lost context or failed layer). */
		onstatus?: (status: SceneStatus | 'loading') => void;
	}

	let {
		layer,
		initialLayer,
		revealed,
		visible,
		fade,
		hold = false,
		reducedMotion,
		oncontroller,
		onstatus
	}: Props = $props();
	let container: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let status = $state<SceneStatus | 'loading'>('loading');
	let flowers = $state(0);
	let controller: HomeSceneController | null = null;
	// The canvas only replaces the CSS fallback once it has drawn a real frame.
	const live = $derived(status === 'ready' || status === 'paused');
	const fallbackLayer = $derived(
		layer === 'underworld' || layer === 'rising' ? 'underworld' : 'surface'
	);

	$effect(() => {
		onstatus?.(status);
	});

	$effect(() => {
		const reduced = reducedMotion;
		controller?.setReducedMotion(reduced);
	});

	onMount(() => {
		let disposed = false;
		// three.js arrives as its own chunk, fetched while the loader is still on screen.
		import('$lib/scene/home-scene')
			.then(({ createHomeScene }) => {
				if (disposed) return;
				controller = createHomeScene(canvas, container, {
					initialLayer: initialLayer(),
					reducedMotion,
					onstatus: (value) => {
						status = value;
						flowers = controller?.flowers ?? flowers;
					}
				});
				if (!controller) status = 'fallback';
				oncontroller?.(controller);
			})
			.catch(() => {
				if (disposed) return;
				status = 'fallback';
				oncontroller?.(null);
			});
		return () => {
			disposed = true;
			controller?.dispose();
			controller = null;
			oncontroller?.(null);
		};
	});
</script>

<div
	class="home-scene"
	class:live
	class:revealed
	bind:this={container}
	data-scene-status={status}
	data-scene-layer={layer}
	data-scene-flowers={flowers || undefined}
	style:--scene-fade={`${fade}ms`}
	aria-hidden="true"
>
	<div
		class="scene-fallback"
		data-fallback-layer={fallbackLayer}
		style:opacity={(!live && (visible || !revealed)) || (live && revealed && hold) ? 1 : 0}
	>
		<span class="fallback-stars"></span>
		<span class="fallback-meadow"></span>
	</div>
	<!-- A layer may add a canvas of its own next to this one, so the fade belongs to the stage. -->
	<div class="scene-stage" style:opacity={revealed && visible && live && !hold ? 1 : 0}>
		<canvas bind:this={canvas}></canvas>
	</div>
</div>

<style>
	/* Outside <main>: no transformed/filtered ancestor, so fixed stays viewport-anchored. */
	.home-scene {
		position: fixed;
		inset: 0;
		z-index: -1;
		overflow: hidden;
		pointer-events: none;
		background: #000;
	}
	canvas {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
	}
	.scene-stage,
	.scene-fallback {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		transition: opacity var(--scene-fade, 800ms) ease;
	}
	.scene-fallback {
		background:
			radial-gradient(120% 60% at 50% 62%, #15151b 0%, #0a0a0e 38%, transparent 70%),
			linear-gradient(to bottom, #050507 0%, #08080b 55%, #030304 100%);
	}
	.scene-fallback[data-fallback-layer='underworld'] {
		background:
			radial-gradient(90% 45% at 50% 82%, #101013 0%, #08080a 50%, transparent 80%),
			linear-gradient(to bottom, #040405 0%, #060607 60%, #09090b 100%);
	}
	.fallback-stars {
		position: absolute;
		inset: 0 0 45%;
		opacity: 0.5;
		background-image:
			radial-gradient(1px 1px at 12% 18%, #fff 50%, transparent 51%),
			radial-gradient(1px 1px at 27% 42%, #fff 50%, transparent 51%),
			radial-gradient(1px 1px at 41% 12%, #fff 50%, transparent 51%),
			radial-gradient(1px 1px at 58% 33%, #fff 50%, transparent 51%),
			radial-gradient(1px 1px at 71% 9%, #fff 50%, transparent 51%),
			radial-gradient(1px 1px at 84% 27%, #fff 50%, transparent 51%),
			radial-gradient(1px 1px at 93% 48%, #fff 50%, transparent 51%),
			radial-gradient(1.5px 1.5px at 6% 55%, #fff 50%, transparent 51%),
			radial-gradient(1.5px 1.5px at 36% 64%, #fff 50%, transparent 51%),
			radial-gradient(1.5px 1.5px at 66% 58%, #fff 50%, transparent 51%);
	}
	/* A soft pale band where the meadow will be, so the wait never reads as empty black. */
	.fallback-meadow {
		position: absolute;
		inset: 52% -10% 0;
		background:
			radial-gradient(65% 16% at 50% 4%, rgb(210 210 225 / 18%), transparent 70%),
			radial-gradient(90% 60% at 50% 100%, rgb(150 150 165 / 10%), transparent 70%);
		opacity: 0.8;
	}
	[data-fallback-layer='underworld'] .fallback-stars,
	[data-fallback-layer='underworld'] .fallback-meadow {
		opacity: 0;
	}
	@media (prefers-reduced-motion: reduce) {
		.scene-stage,
		.scene-fallback {
			transition-duration: 200ms;
		}
	}
</style>
