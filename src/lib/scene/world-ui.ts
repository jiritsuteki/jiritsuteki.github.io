import { INTERACTIVE, PANEL_SELECTOR } from './snap-input';

/** Everything that is page, not world: input over it never reaches the world behind. */
const UI = [
	INTERACTIVE,
	PANEL_SELECTOR,
	'header',
	'nav',
	'[data-home-header]',
	'[data-surface-return]',
	'.surface-overlay',
	'[role="dialog"]'
].join(', ');

export const overUi = (target: EventTarget | null) =>
	target instanceof Element && target.closest(UI) !== null;

export function typing(target: EventTarget | null) {
	if (!(target instanceof HTMLElement)) return false;
	return (
		target.isContentEditable ||
		target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !==
			null
	);
}
