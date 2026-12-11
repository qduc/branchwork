<script lang="ts">
  import { ChevronRight } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  let { title, count, open = $bindable(false), children, trailing }: { title: string; count?: number; open?: boolean; children: Snippet; trailing?: Snippet } = $props();
</script>
<section class="disclosure"><div class="disclosure-heading"><button type="button" aria-expanded={open} onclick={() => open = !open}><ChevronRight class={open ? 'open' : ''} size={14} /><span>{title}</span>{#if count !== undefined}<span class="count-pill">{count}</span>{/if}</button>{#if trailing}{@render trailing()}{/if}</div>{#if open}<div class="disclosure-body">{@render children()}</div>{/if}</section>
