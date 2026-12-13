<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false), at }: { open?: boolean; at?: string } = $props();
  let checkout = $state('');
  let start = $state('');
  $effect(() => {
    if (open) untrack(() => { checkout = checkoutStore.id; start = at ?? checkoutStore.status?.head ?? ''; });
  });
  let name = $state('');
  let switchAfter = $state(true);
  let busy = $state(false);
  let error = $state('');
  async function create() {
    if (!start || checkoutStore.id !== checkout) return;
    const originatingCheckout = checkout;
    const branch = name;
    const shouldSwitch = switchAfter;
    error = '';
    busy = true;
    try {
      await new BranchworkClient(originatingCheckout).createBranch(branch, start, shouldSwitch);
      if (checkoutStore.id === originatingCheckout) open = false;
      await checkoutStore.refreshAfterOperation(originatingCheckout, shouldSwitch);
      if (checkoutStore.id === originatingCheckout) toasts.notify(`Created branch ${branch}.`, 'success');
    }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Create branch" subtitle={`${checkoutStore.status?.repo} · ${start.slice(0, 7)}`} bind:open {busy} {error} size="sm" popover={true}>
  <label>Branch name<input bind:value={name} placeholder="feature/my-work" /></label><label class="checkbox"><input type="checkbox" bind:checked={switchAfter} /> Switch to new branch</label>
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button variant="primary" onclick={create} disabled={busy || !start || !name.trim()}>Create branch</Button>{/snippet}
</Modal>
