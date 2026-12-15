<script lang="ts">
  import { ChevronDown } from '@lucide/svelte';
  import { toasts } from '../../stores/toast.svelte';

  let button = $state<HTMLButtonElement>();
  let open = $state(false);

  async function show() {
    if (!button || open) return;
    const { left, bottom } = button.getBoundingClientRect();
    open = true;
    try {
      await window.__TAURI__!.core.invoke('show_file_menu', { x: left, y: bottom });
    } catch (error) {
      toasts.notifyError(error);
    } finally {
      open = false;
    }
  }

  function shortcut(event: KeyboardEvent) {
    if (!button || button.closest('[inert]') || event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.altKey ? event.key.toLowerCase() !== 'f' : event.key !== 'F10') return;
    event.preventDefault();
    if (!event.repeat) void show();
  }
</script>

<svelte:window onkeydown={shortcut} />
{#if window.__BRANCHWORK_FILE_MENU__}
  <button bind:this={button} type="button" aria-haspopup="menu" aria-expanded={open}
    aria-keyshortcuts="Alt+F F10" title="File (Alt+F)" onclick={show}>
    File <ChevronDown size={13} />
  </button>
{/if}

<style>
  button { display:flex; flex:none; align-self:center; align-items:center; gap:4px; height:28px; padding:0 7px; border-radius:4px }
  button:hover, button[aria-expanded=true] { background:var(--color-selection) }
</style>
