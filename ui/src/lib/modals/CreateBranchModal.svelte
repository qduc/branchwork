<script lang="ts">
  import { tick } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { ApiError, BranchworkClient, type CheckoutRevision } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { router } from '../stores/router.svelte';
  import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false), at }: { open?: boolean; at?: string } = $props();
  let checkout = $state('');
  let source = $state.raw<Pick<CheckoutRevision, 'head' | 'currentRef'>>();
  const start = $derived(at ?? source?.head);
  const branch = $derived(source?.currentRef.replace(/^refs\/heads\//, '') || 'Detached HEAD');
  const context = $derived([checkoutStore.repositoryLabel, !at && start ? branch : '', start?.slice(0, 7)].filter(Boolean).join(' · '));
  function captureSource() {
    const { head, currentRef } = checkoutStore.status ?? {};
    if (head !== undefined && currentRef !== undefined) {
      checkout = checkoutStore.id;
      source = { head, currentRef };
    }
  }
  $effect(() => {
    if (!open) source = undefined;
    else if (!source) captureSource();
  });
  let name = $state('');
  let switchAfter = $state(true);
  let busy = $state(false);
  let error = $state('');
  let stale = $state(false);
  async function reviewAgain() {
    busy = true;
    await checkoutStore.refresh(true);
    busy = false;
    if (checkout !== checkoutStore.id) return;
    if (checkoutStore.error) { error = checkoutStore.error; return; }
    captureSource();
    stale = false;
    error = '';
    await tick();
    document.getElementById('new-branch-name')?.focus();
  }
  async function create() {
    if (busy || stale || !name.trim() || !start || !source || checkoutStore.id !== checkout) return;
    const originatingCheckout = checkout;
    const branch = name;
    const shouldSwitch = switchAfter;
    error = '';
    busy = true;
    try {
      await new BranchworkClient(originatingCheckout).createBranch(branch, start, shouldSwitch ? source : undefined);
      if (checkoutStore.id === originatingCheckout) open = false;
      await checkoutStore.refreshAfterOperation(originatingCheckout, shouldSwitch);
      if (checkoutStore.id === originatingCheckout) toasts.notify(`Created branch ${branch}.`, 'success');
    }
    catch (cause) {
      stale = cause instanceof ApiError && cause.status === 412;
      error = cause instanceof Error ? cause.message : String(cause);
    }
    finally { busy = false; }
    if (error && checkoutStore.id === checkout) {
      await tick();
      document.getElementById(stale ? 'review-branch-source' : 'new-branch-name')?.focus();
    }
  }
</script>
<Modal title="Create branch" subtitle={context} bind:open {busy} {error} size="sm" popover={true}>
  {#if !source}
    <p>Loading the current branch…</p>
  {:else if !start}
    <p>Create the first commit on <strong>{branch}</strong> in Local Changes before branching from it.</p>
  {:else}
    <label>Branch name<input id="new-branch-name" bind:value={name} readonly={busy} placeholder="feature/my-work"
      onkeydown={(event) => { if (event.key === 'Enter' && !event.isComposing) void create(); }} /></label>
    <label class="checkbox"><input type="checkbox" bind:checked={switchAfter} disabled={busy}> Switch to new branch</label>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    {#if source && !start}
      <Button variant="primary" onclick={() => { open = false; router.checkout(checkout, 'changes'); }}>Open Local Changes</Button>
    {:else if stale}
      <Button id="review-branch-source" variant="primary" onclick={reviewAgain} disabled={busy}>Review again</Button>
    {:else if start}
      <Button variant="primary" onclick={create} disabled={busy || !name.trim()}>Create branch</Button>
    {/if}
  {/snippet}
</Modal>
