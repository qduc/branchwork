<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props { id?: string; label: string; size?: 'sm' | 'md'; disabled?: boolean; active?: boolean; badge?: number; onclick?: (event: MouseEvent) => void; children: Snippet; }
  let { id, label, size = 'md', disabled = false, active = false, badge, onclick, children }: Props = $props();
</script>
<button {id} class="icon-button {size}" class:active {disabled} {onclick} aria-label={label} title={label}>
  {@render children()}
  {#if badge !== undefined}<span class="badge-dot">{badge > 99 ? '99+' : badge}</span>{/if}
</button>
