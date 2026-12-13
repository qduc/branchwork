<script lang="ts">
  import { CircleCheck, X } from '@lucide/svelte';
  import { toasts } from '../../stores/toast.svelte';
  import { scrollable } from './scrollable';
</script>
<div class="toast-viewport" aria-live="polite" aria-atomic="false">
  {#each toasts.items as toast (toast.id)}
    <div class="toast {toast.tone}" role={toast.tone === 'error' ? 'alert' : 'status'}
      onpointerenter={() => toasts.pause(toast.id)} onfocusin={() => toasts.pause(toast.id)}
      onpointerleave={event => { if (!event.currentTarget.contains(document.activeElement)) toasts.resume(toast); }}
      onfocusout={event => { if (!event.currentTarget.matches(':hover')) toasts.resume(toast); }}>
      {#if toast.tone === 'success'}<CircleCheck size={15} color="var(--color-green)" />{/if}
      <div use:scrollable={toast.message}><strong>{toast.message}</strong>{#if toast.detail}<p>{toast.detail}</p>{/if}</div>
      <button class="icon-button sm" aria-label="Dismiss notification" onclick={() => toasts.dismiss(toast.id)}><X size={14} /></button>
    </div>
  {/each}
</div>
