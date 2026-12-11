<script lang="ts">
  import { Search } from '@lucide/svelte';
  interface Props { id?: string; value?: string; placeholder?: string; label?: string; shortcut?: string; oninput?: (value: string) => void; onkeydown?: (event: KeyboardEvent) => void; }
  let { id, value = $bindable(''), placeholder = 'Search…', label = 'Search', shortcut, oninput, onkeydown }: Props = $props();
</script>
<label class="search-input">
  <Search size={14} strokeWidth={1.75} />
  <span class="sr-only">{label}</span>
  <input {id} bind:value {placeholder} aria-label={label} aria-keyshortcuts={shortcut} oninput={(event) => oninput?.(event.currentTarget.value)} {onkeydown} />
</label>
