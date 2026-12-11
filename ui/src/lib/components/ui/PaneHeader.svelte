<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props { title: string; count?: number; icon?: Snippet; trailing?: Snippet; }
  let { title, count, icon, trailing }: Props = $props();
</script>
<header class="pane-header">
  {#if icon}<span class="pane-leading">{@render icon()}</span>{/if}
  <h2>{title}</h2>
  {#if count !== undefined}<span class="count-pill">{count}</span>{/if}
  {#if trailing}<div class="pane-actions">{@render trailing()}</div>{/if}
</header>
