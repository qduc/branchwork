<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props { id?: string; label: string; shortcut?: string; size?: 'sm' | 'md'; disabled?: boolean; active?: boolean; expanded?: boolean; badge?: number; onclick?: (event: MouseEvent) => void; children: Snippet; }
  let { id, label, shortcut, size = 'md', disabled = false, active, expanded, badge, onclick, children }: Props = $props();
</script>
<button type="button" {id} class="icon-button {size}" class:active {disabled} {onclick} aria-label={label} aria-expanded={expanded} aria-pressed={expanded === undefined ? active : undefined} aria-keyshortcuts={shortcut} title={shortcut ? `${label} (${shortcut})` : label}>
  {@render children()}
  {#if badge !== undefined}<span class="badge-dot">{badge > 99 ? '99+' : badge}</span>{/if}
</button>
