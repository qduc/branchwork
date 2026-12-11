<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { RewriteInfo } from '../types/git';

  let { open = $bindable(false), onaction }: { open?: boolean; onaction: (action: string) => void } = $props();
  const choices = [
    ['create-branch', 'Create branch…'], ['tag', 'Create tag…'], ['checkout', 'Check out revision…'],
    ['cherry-pick', 'Cherry-pick…'], ['batch-pick', 'Cherry-pick to another branch…'], ['revert', 'Revert…'], ['fixup', 'Create fixup commit…'],
    ['squash', 'Create squash commit…'], ['interactive-rebase', 'Plan interactive rebase…'],
    ['autosquash', 'Review autosquash…'], ['reset', 'Reset to this commit…']
  ];
  const rewriteLabels = { reword: 'Edit commit message', squash: 'Squash through HEAD', drop: 'Drop commit' };
  let ref = $state('');
  let checkout = $state('');
  let operation = $state<keyof typeof rewriteLabels | ''>('');
  let plan = $state<RewriteInfo | null>(null);
  let message = $state('');
  let busy = $state(false);
  let error = $state('');
  const isHead = $derived(!!ref && ref === checkoutStore.status?.head);
  const ready = $derived(!!operation && !!plan?.eligible && checkout === checkoutStore.id &&
    (operation === 'drop' ? plan.canDrop : !!message.trim() && (operation !== 'squash' || (plan.count ?? 0) > 1)));

  $effect(() => {
    if (open) untrack(() => {
      ref = checkoutStore.activeCommit?.id ?? '';
      checkout = checkoutStore.id;
    });
  });

  async function review(next: keyof typeof rewriteLabels) {
    operation = next;
    busy = true;
    error = '';
    plan = null;
    try {
      plan = await new BranchworkClient(checkout).rewrite<RewriteInfo>({ ref });
      message = plan.message ?? '';
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }

  async function apply() {
    if (!ready || !plan) return;
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      await new BranchworkClient(checkout).rewrite({ ref, op: operation, head: plan.head, branch: plan.branch }, operation === 'drop' ? '' : message);
      if (checkoutStore.id === checkout) open = false;
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (checkoutStore.id !== checkout) return;
      toasts.notify('History rewritten. Previous tip saved in History backups.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      await checkoutStore.refreshAfterOperation(checkout);
    } finally { busy = false; }
  }
</script>

<Modal title={operation ? rewriteLabels[operation] : 'Commit actions'} subtitle={ref ? ref.slice(0, 12) : undefined} bind:open {busy} {error}>
  {#if !operation}
    <div class="workflow-list">
      {#each choices as [action, label]}
        <Button onclick={() => onaction(`${action}:${ref}`)} disabled={!ref}>{label}</Button>
      {/each}
      {#if isHead}
        <Button onclick={() => onaction(`reword:${ref}`)}>Edit latest commit message…</Button>
        <Button onclick={() => onaction(`undo:${ref}`)}>Undo latest commit…</Button>
      {/if}
      {#each Object.entries(rewriteLabels) as [action, label]}
        <Button onclick={() => review(action as keyof typeof rewriteLabels)} disabled={!ref}>{label}…</Button>
      {/each}
    </div>
  {:else if plan?.eligible}
    <p>Review {plan.count} {plan.count === 1 ? 'commit' : 'commits'} through <code>{plan.head?.slice(0, 12)}</code> on <strong>{plan.branch?.replace(/^refs\/heads\//, '')}</strong>. The previous tip is saved in History backups.</p>
    {#if operation === 'drop' && !plan.canDrop}<p>The initial commit cannot be dropped here.</p>
    {:else if operation === 'squash' && (plan.count ?? 0) < 2}<p>Choose at least two commits to squash.</p>
    {:else if operation !== 'drop'}<label>Commit message<textarea rows="6" bind:value={message}></textarea></label>{/if}
  {:else if plan}
    <p>{plan.reason}</p>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Close</Button>
    {#if operation}
      <Button onclick={() => { operation = ''; error = ''; }} disabled={busy}>Back</Button>
      <Button onclick={apply} variant={operation === 'drop' ? 'danger' : 'primary'} disabled={busy || !ready}>{rewriteLabels[operation]}</Button>
    {/if}
  {/snippet}
</Modal>
