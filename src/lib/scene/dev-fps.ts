/**
 * Dev-only frame meter for manual checks: open the home page with `?fps` under `npm run dev`.
 * The controller imports this behind `import.meta.env.DEV`, so production builds never ship it.
 * Frame time is the interval between RAF callbacks (what the visitor feels); CPU is the time
 * spent inside update + render submission (GPU work is asynchronous and not included).
 */
export function createFpsMeter(info: () => { layer: string; calls: number }) {
	const box = document.createElement('div');
	box.setAttribute('data-dev-fps', '');
	box.setAttribute('aria-hidden', 'true');
	Object.assign(box.style, {
		position: 'fixed',
		left: '8px',
		bottom: '8px',
		zIndex: '9999',
		padding: '4px 7px',
		font: '11px/1.35 ui-monospace, monospace',
		color: '#d7ffd9',
		background: 'rgb(0 0 0 / 72%)',
		borderRadius: '4px',
		pointerEvents: 'none',
		whiteSpace: 'pre'
	} satisfies Partial<CSSStyleDeclaration>);
	document.body.append(box);

	let last = 0;
	let frames = 0;
	let sum = 0;
	let worst = 0;
	let cpu = 0;
	let windowStart = 0;

	return {
		frame(now: number, cpuMs: number) {
			// Skip the gap after a paused loop (hidden tab, reduced motion).
			if (last && now - last < 250) {
				const interval = now - last;
				frames++;
				sum += interval;
				worst = Math.max(worst, interval);
				cpu += cpuMs;
			}
			last = now;
			windowStart ||= now;
			if (now - windowStart < 500 || !frames) return;
			const { layer, calls } = info();
			box.textContent =
				`${((frames * 1000) / sum).toFixed(0)} fps  ${(sum / frames).toFixed(1)} ms` +
				`  worst ${worst.toFixed(1)}\ncpu ${(cpu / frames).toFixed(2)} ms  ${layer}  draws ${calls}`;
			frames = 0;
			sum = 0;
			worst = 0;
			cpu = 0;
			windowStart = now;
		},
		dispose() {
			box.remove();
		}
	};
}
