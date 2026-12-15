<script lang="ts">
  import { onMount } from 'svelte';
  import { Copy, Minus, Square, X } from '@lucide/svelte';
  import { toasts } from '../../stores/toast.svelte';

  const frame = window.__TAURI__!.window.getCurrentWindow();
  let maximized = $state(false);
  let action = $derived(maximized ? 'Restore' : 'Maximize');

  async function sync() {
    maximized = await frame.isMaximized();
  }
  onMount(() => { void sync(); });

  // GTK grabs the pointer as soon as dragging starts, swallowing the second click.
  let press: MouseEvent | undefined;
  function down(event: MouseEvent) {
    press = undefined;
    const target = event.target;
    if (event.button !== 0 || !(target instanceof Element) ||
        !target.closest('.window-header,.window-controls') ||
        target.closest('button,a,input,select,textarea,[role=button],[role=menu],[contenteditable]')) return;
    event.preventDefault();
    if (event.detail === 2) void run('toggleMaximize');
    else press = event;
  }

  function move(event: MouseEvent) {
    if (!press || !(event.buttons & 1)) return;
    if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < 3) return;
    press = undefined;
    void run('startDragging');
  }

  async function run(command: 'startDragging' | 'minimize' | 'toggleMaximize' | 'close') {
    try {
      await frame[command]();
    } catch (error) {
      toasts.notifyError(error);
    }
  }
</script>

<svelte:window onresize={sync} onmousedown={down} onmousemove={move}
  onmouseup={() => press = undefined} onblur={() => press = undefined} />
<div class="window-controls" role="group" aria-label="Window controls">
  <button aria-label="Minimize" title="Minimize" onclick={() => run('minimize')}><Minus size={15} /></button>
  <button aria-label={action} title={action} onclick={() => run('toggleMaximize')}>
    {#if maximized}<Copy size={13} />{:else}<Square size={12} />{/if}
  </button>
  <button class="close" aria-label="Close window" title="Close window" onclick={() => run('close')}><X size={16} /></button>
</div>

<style>
  .window-controls {
    position:fixed; top:0; right:0; z-index:calc(var(--z-modal) + 1);
    display:flex; height:38px; color:var(--color-muted);
  }
  :global(body:has(.modal-layer:not(.popover-layer))) .window-controls {
    width:100%; justify-content:flex-end; background:var(--color-side);
  }
  button { display:grid; place-items:center; width:38px; cursor:default }
  button:hover { background:var(--color-raised); color:var(--color-text) }
  button.close:hover { background:#c42b36; color:white }
</style>
