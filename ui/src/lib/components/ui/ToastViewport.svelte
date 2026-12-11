<script lang="ts">
  import { X } from '@lucide/svelte';
  import { toasts } from '../../stores/toast.svelte';
</script>
<div class="toast-viewport" aria-live="polite" aria-atomic="false">
  {#each toasts.items as toast (toast.id)}
    <div class="toast {toast.tone}" role={toast.tone === 'error' ? 'alert' : 'status'}>
      <div><strong>{toast.message}</strong>{#if toast.detail}<p>{toast.detail}</p>{/if}</div>
      <button aria-label="Dismiss notification" onclick={() => toasts.dismiss(toast.id)}><X size={14} /></button>
    </div>
  {/each}
</div>
