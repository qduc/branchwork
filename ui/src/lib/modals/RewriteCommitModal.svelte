<script lang="ts" module>
  export type RewriteOperation = 'reword' | 'squash' | 'drop';
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { plural } from '../text';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { RewriteInfo } from '../types/git';

  let { open = $bindable(false), operation, target }: { open?: boolean; operation: RewriteOperation; target: string } = $props();
  const rewriteLabels = { reword: 'Edit commit message', squash: 'Squash through HEAD', drop: 'Drop commit' };
  let ref = $state('');
  let checkout = $state('');
  let plan = $state<RewriteInfo | null>(null);
  let message = $state('');
  let busy = $state(false);
  let error = $state('');
  const ready = $derived(!!plan?.eligible && checkout === checkoutStore.id &&
    (operation === 'drop' ? plan.canDrop : !!message.trim() && (operation !== 'squash' || (plan.count ?? 0) > 1)));

  $effect(() => {
    if (open) untrack(() => {
      ref = target;
      checkout = checkoutStore.id;
      void review();
    });
  });

  async function review() {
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

<Modal title={rewriteLabels[operation]} subtitle={ref.slice(0, 12)} bind:open {busy} {error}>
  {#if busy && !plan}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if plan?.eligible}
    {#if operation === 'drop' && !plan.canDrop}<Verdict tone="warn">The initial commit can't be dropped here</Verdict>
    {:else if operation === 'squash' && (plan.count ?? 0) < 2}<Verdict tone="warn">Choose an older commit to squash through HEAD</Verdict>
    {:else}
      <Verdict tone={operation === 'drop' ? 'danger' : 'warn'} note="The old tip is saved in History backups.">
        Rewrites {plural(plan.count ?? 0, 'commit')} on {plan.branch?.replace(/^refs\/heads\//, '')}
      </Verdict>
      {#if operation !== 'drop'}<label>Commit message<textarea rows="6" bind:value={message}></textarea></label>{/if}
    {/if}
  {:else if plan}
    <Verdict tone="warn">{plan.reason}</Verdict>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    <Button onclick={apply} variant={operation === 'drop' ? 'danger' : 'primary'} disabled={busy || !ready}>{rewriteLabels[operation]}</Button>
  {/snippet}
</Modal>
