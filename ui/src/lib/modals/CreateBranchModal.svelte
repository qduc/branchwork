<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false), at = checkoutStore.status?.head ?? 'HEAD' }: { open?: boolean; at?: string } = $props();
  let name = $state('');
  let switchAfter = $state(true);
  let busy = $state(false);
  let error = $state('');
  async function create() {
    busy = true;
    try { await new BranchworkClient(checkoutStore.id).createBranch(name, at, switchAfter); open = false; await checkoutStore.refresh(); toasts.notify(`Created branch ${name}.`, 'success'); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Create branch" subtitle={`${checkoutStore.status?.repo} · ${at.slice(0, 7)}`} bind:open {busy} {error} size="sm">
  <label>Branch name<input bind:value={name} placeholder="feature/my-work" /></label><label class="checkbox"><input type="checkbox" bind:checked={switchAfter} /> Switch to new branch</label>
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button variant="primary" onclick={create} disabled={busy || !name.trim()}>Create branch</Button>{/snippet}
</Modal>
