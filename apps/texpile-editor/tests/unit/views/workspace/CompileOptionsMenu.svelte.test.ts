// @vitest-environment jsdom
import { it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import CompileOptionsMenu from '../../../../src/views/workspace/CompileOptionsMenu.svelte';
import { AnchoredMenu } from '../../../../src/lib/pdf-view/anchoredMenu.svelte';
import { remoteBuild, type BuildTarget } from '$lib/mirror/remoteBuild.svelte';
import { mirrorStatus } from '$lib/mirror/mirrorStatus.svelte';

let app: Record<string, unknown> | null = null;
let stop: (() => void) | null = null;
afterEach(() => {
	if (app) unmount(app);
	stop?.();
	remoteBuild.current = null;
	mirrorStatus.end();
	app = stop = null;
	document.body.innerHTML = '';
});

function open(busy = false): AnchoredMenu {
	let menu!: AnchoredMenu;
	stop = $effect.root(() => {
		menu = new AnchoredMenu('start');
	});
	menu.button = document.body.appendChild(document.createElement('button'));
	menu.toggle();
	app = mount(CompileOptionsMenu, {
		target: document.body.appendChild(document.createElement('div')),
		props: {
			menu,
			buildControl: {
				busy,
				chooseBuild: (target: BuildTarget) => (remoteBuild.preference = { target, engine: 'pdflatex' })
			},
			onConfigure: () => {},
			onFromScratch: () => {},
			onCleanAux: () => {},
			latexmkActions: true,
			onShowOutput: () => {},
			outputAvailable: true
		}
	});
	flushSync();
	return menu;
}

// the menu opens with the focus still on its chevron, so the key reaches the window, not the menu
it('closes on Escape', () => {
	const menu = open();
	window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
	flushSync();
	expect(menu.open).toBe(false);
});

// hung inside the PDF bar, the bar clipped it out of sight
it('is fixed to its chevron rather than placed in the bar', () => {
	open();
	expect(document.querySelector('[role=menu]')?.className).toContain('fixed');
	expect(document.querySelectorAll('[role=menuitemradio]')).toHaveLength(0);
});

function mirror() {
	mirrorStatus.begin('overleaf');
	remoteBuild.current = {
		compile: async () => {
			throw new Error('Picking a target must not compile');
		},
		stop: async () => {},
		syncForward: async () => null,
		syncInverse: async () => null,
		setMainFile: async () => {}
	};
}

it('shows the chosen location, switches without compiling and reopens checked', () => {
	mirror();
	const menu = open();
	const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]'));
	expect(items()).toHaveLength(2);
	expect(items()[0].getAttribute('aria-checked')).toBe('true');
	expect(items()[1].textContent).toContain('pdfLaTeX');
	items()[1].click();
	flushSync();
	expect(menu.open).toBe(false);
	expect(remoteBuild.local).toBe(true);
	menu.toggle();
	flushSync();
	expect(items()[1].getAttribute('aria-checked')).toBe('true');
	items()[0].click();
	flushSync();
	expect(remoteBuild.local).toBe(false);
});

it('keeps both target choices visible but disabled while compiling', () => {
	mirror();
	open(true);
	expect(document.querySelectorAll('[role=menuitemradio]:disabled')).toHaveLength(2);
});
