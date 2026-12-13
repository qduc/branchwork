<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props { id?: string; variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'positive'; size?: 'sm' | 'md'; disabled?: boolean; type?: 'button' | 'submit'; form?: string; onclick?: (event: MouseEvent) => void; children: Snippet; icon?: Snippet; trailing?: Snippet; title?: string; }
  let { id, variant = 'secondary', size = 'md', disabled = false, type = 'button', form, onclick, children, icon, trailing, title }: Props = $props();
</script>
<button {id} class:primary={variant === 'primary'} class:danger={variant === 'danger'} class:positive={variant === 'positive'} class:ghost={variant === 'ghost'} class="button {size}" {disabled} {type} {form} {onclick} {title}>
  {#if icon}<span class="icon">{@render icon()}</span>{/if}
  <span class="button-label">{@render children()}</span>
  {#if trailing}<span class="trailing">{@render trailing()}</span>{/if}
</button>
