<script lang="ts">
  import { Search } from '@lucide/svelte';
  interface Props { id?: string; value?: string; placeholder?: string; label?: string; shortcut?: string; onclear?: () => void; oninput?: (value: string) => void; onkeydown?: (event: KeyboardEvent) => void; }
  let { id, value = $bindable(''), placeholder = 'Search…', label = 'Search', shortcut, onclear, oninput, onkeydown }: Props = $props();
  function handleKey(event: KeyboardEvent) {
    if (onclear && event.key === 'Escape' && !event.defaultPrevented && !event.isComposing &&
        (value || event.repeat) && !document.querySelector('[role=dialog],.context-menu')) {
      // Keep a held Escape from closing the surrounding editor after clearing.
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onclear();
      return;
    }
    onkeydown?.(event);
  }
</script>
<label class="search-input">
  <Search size={14} strokeWidth={1.75} />
  <span class="sr-only">{label}</span>
  <input {id} bind:value {placeholder} aria-label={label} aria-keyshortcuts={shortcut} oninput={(event) => oninput?.(event.currentTarget.value)} onkeydown={handleKey} />
</label>
