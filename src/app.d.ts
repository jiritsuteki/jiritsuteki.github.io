// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			/** Shallow home entry: present only on the Underworld layer (see layer-state.svelte.ts). */
			layer?: 'underworld';
		}
		// interface Platform {}
	}
}

export {};
