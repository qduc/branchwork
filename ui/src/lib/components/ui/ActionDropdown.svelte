<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ChevronDown } from '@lucide/svelte';
  export interface MenuItem { label: string; action?: () => void; disabled?: boolean; reason?: string; danger?: boolean; shortcut?: string; divider?: boolean; }
  let { label, items, trigger }: { label: string; items: MenuItem[]; trigger?: Snippet } = $props();
  let open = $state(false);
</script>
<div class="action-dropdown">
  <button class="button md secondary" type="button" aria-haspopup="menu" aria-expanded={open} onclick={() => open = !open}>{#if trigger}{@render trigger()}{:else}{label}{/if}<ChevronDown size={14} /></button>
  {#if open}<div class="menu" role="menu">{#each items as item}{#if item.divider}<hr />{:else}<button role="menuitem" class:danger={item.danger} disabled={item.disabled} title={item.reason} onclick={() => { item.action?.(); open = false; }}><span>{item.label}</span>{#if item.shortcut}<kbd>{item.shortcut}</kbd>{/if}</button>{/if}{/each}</div>{/if}
</div>
