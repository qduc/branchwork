<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let message = $state('');
  let paths = $state<string[]>([]);
  let busy = $state(false);
  let error = $state('');
  $effect(() => {
    const status = checkoutStore.status;
    if (open && status?.tree) void new BranchworkClient(checkoutStore.id)
      .previewAmend({ tree: status.tree, currentRef: status.currentRef, head: status.head })
      .then(value => { message = value.message; paths = value.paths; })
      .catch(cause => error = cause.message);
  });
  async function amend() { busy = true; try { await checkoutStore.commit(message, paths.length ? '1' : 'message'); open = false; } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { busy = false; } }
</script>
<Modal title={paths.length ? 'Amend latest commit' : 'Edit latest commit message'} bind:open {busy} {error}>
  <label>Commit message<textarea bind:value={message}></textarea></label>{#if paths.length}<p class="muted">{paths.length} staged paths will be included.</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false}>Cancel</Button><Button variant="primary" disabled={busy || !message.trim()} onclick={amend}>Amend</Button>{/snippet}
</Modal>
