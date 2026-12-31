<script lang="ts">
	// the Compile button's chevron menu: actions on the compile's output, then the command itself
	import { BrushCleaning, FolderOpen, RotateCcw, Settings2, Cloud, Monitor, Check } from '@lucide/svelte';
	import { menuItemClass, menuPanelClass, separatorClass, menuGroupLabelClass } from '$lib/menus/menuStyles';
	import { remoteBuild, localEngines } from '$lib/mirror/remoteBuild.svelte';
	import type { BuildControl } from '$lib/workspace/compilePipeline.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { AnchoredMenu } from '$lib/pdf-view/anchoredMenu.svelte';

	type Props = {
		menu: AnchoredMenu;
		buildControl: BuildControl;
		onConfigure: () => void;
		/** latexmk -gg and -c (compileResolve); both rows show only when those apply */
		onFromScratch: () => void;
		onCleanAux: () => void;
		latexmkActions: boolean;
		onShowOutput: () => void;
		/** a compiled PDF exists to reveal; the row stays, greyed, so it is discoverable */
		outputAvailable: boolean;
	};
	let { menu, buildControl, onConfigure, onFromScratch, onCleanAux, latexmkActions, onShowOutput, outputAvailable }: Props = $props();

	const ROW = `${menuItemClass} whitespace-nowrap`;
	const targets = ['cloud', 'local'] as const;
	function pick(action: () => void) {
		menu.close();
		action();
	}
</script>

{#if menu.open}
	<div
		bind:this={menu.el}
		class="{menuPanelClass} fixed z-1300 flex max-h-[var(--available-height)] min-w-48 flex-col overflow-y-auto"
		style={menu.style}
		role="menu"
	>
		{#if remoteBuild.current}
			<div class={menuGroupLabelClass}>{m.mirror_build_target()}</div>
			{#each targets as target (target)}
				{@const local = target === 'local'}
				{@const Icon = local ? Monitor : Cloud}
				{@const selected = remoteBuild.preference.target === target}
				<button
					class={ROW}
					role="menuitemradio"
					aria-checked={selected}
					disabled={buildControl.busy}
					onclick={() => pick(() => buildControl.chooseBuild(target))}
				>
					<Icon class="size-4 shrink-0" />
					<span class="cap-center">{local ? m.mirror_build_local() : m.mirror_build_cloud()}</span>
					<span class="text-muted ml-auto text-xs">{local ? localEngines[remoteBuild.preference.engine] : 'Overleaf'}</span>
					<Check class="size-4 shrink-0 {selected ? 'text-primary-600-400' : 'invisible'}" />
				</button>
			{/each}
			<div class={separatorClass}></div>
		{/if}
		{#if latexmkActions}
			<button class={ROW} onclick={() => pick(onFromScratch)} disabled={buildControl.busy}>
				<RotateCcw class="size-4 shrink-0" />
				<span class="cap-center">{m.wsview_recompile_from_scratch()}</span>
			</button>
			<button class={ROW} onclick={() => pick(onCleanAux)} disabled={buildControl.busy}>
				<BrushCleaning class="size-4 shrink-0" />
				<span class="cap-center">{m.wsview_clean_aux_files()}</span>
			</button>
		{/if}
		{#if !remoteBuild.cloud}
			<button class={ROW} onclick={() => pick(onShowOutput)} disabled={!outputAvailable}>
				<FolderOpen class="size-4 shrink-0" />
				<span class="cap-center">{m.wsview_show_output_in_folder()}</span>
			</button>
		{/if}
		<!-- a lone row over a divider reads as a menu missing half; the divider needs a group above it -->
		{#if latexmkActions}
			<div class={separatorClass}></div>
		{/if}
		<button class={ROW} onclick={() => pick(onConfigure)}>
			<Settings2 class="size-4 shrink-0" />
			<span class="cap-center">{remoteBuild.current ? m.mirror_build_settings() : m.wsview_configure_compile_command()}</span>
		</button>
	</div>
{/if}
