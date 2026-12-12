<script lang="ts">
  import { ChevronRight } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';

  let { title, count, open, ontoggle, items, children }: {
    title: string; count?: number; open: boolean; ontoggle: () => void;
    items: MenuItem[]; children: Snippet;
  } = $props();
</script>

<section class="disclosure">
  <ActionContextMenu label={title + ' branch section'} {items}>
    <div class="disclosure-heading">
      <button type="button" aria-expanded={open} onclick={ontoggle}>
        <ChevronRight class={open ? 'open' : ''} size={14} />
        <span>{title}</span>
        {#if count !== undefined}<span class="count-pill">{count}</span>{/if}
      </button>
    </div>
  </ActionContextMenu>
  {#if open}<div class="disclosure-body">{@render children()}</div>{/if}
</section>
