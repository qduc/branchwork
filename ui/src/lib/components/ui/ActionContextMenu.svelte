<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { MenuItem } from './ActionDropdown.svelte';
  let { items, children }: { items: MenuItem[]; children: Snippet } = $props();
  let position = $state<{ x: number; y: number } | null>(null);
  function show(event: MouseEvent) { event.preventDefault(); position = { x: event.clientX, y: event.clientY }; }
</script>
<div role="presentation" oncontextmenu={show}>{@render children()}</div>
{#if position}<div class="menu context-menu" role="menu" style:left={`${position.x}px`} style:top={`${position.y}px`}>{#each items as item}<button role="menuitem" class:danger={item.danger} disabled={item.disabled} title={item.reason} onclick={() => { item.action?.(); position = null; }}>{item.label}</button>{/each}</div>{/if}
<svelte:window onclick={() => { position = null; }} />
