<script lang="ts" module>
  export type RewriteOperation = 'reword' | 'squash' | 'drop';
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { scrollable } from '../components/ui/scrollable';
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
  let editor = $state<HTMLTextAreaElement>();
  const retryId = $props.id();
  const unchanged = $derived(operation === 'reword' &&
    message.replace(/[\r\n]+$/, '') === plan?.message?.replace(/\r\n/g, '\n').replace(/[\r\n]+$/, ''));
  const ready = $derived(!!plan?.eligible && !unchanged && checkout === checkoutStore.id &&
    (operation === 'drop' ? plan.canDrop : !!message.trim() && (operation !== 'squash' || (plan.count ?? 0) > 1)));

  $effect(() => {
    if (open) untrack(() => {
      ref = target;
      checkout = checkoutStore.id;
      void review();
    });
  });

  async function review(preserveMessage = false) {
    busy = true;
    error = '';
    plan = null;
    try {
      plan = await new BranchworkClient(checkout).rewrite<RewriteInfo>({ ref, op: operation });
      if (!preserveMessage) message = plan.message?.replace(/\r\n/g, '\n') ?? '';
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
    await tick();
    if (open) (editor ?? document.getElementById(retryId))?.focus();
  }

  async function apply() {
    if (busy || !ready || !plan) return;
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      const result = await new BranchworkClient(checkout).rewrite<{ replacement?: string }>(
        { ref, op: operation, head: plan.head, branch: plan.branch }, operation === 'drop' ? '' : message);
      const follow = checkoutStore.activeCommit?.id === ref && result.replacement;
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (checkoutStore.id !== checkout) return;
      // A second branch can keep the original commit visible. Stay within the current Log scope.
      const rows = checkoutStore.history?.rows;
      const replacement = follow && rows?.find(row => row.id === follow);
      const active = checkoutStore.activeCommit?.id;
      const selected = replacement && (active === ref || (active === rows?.[0]?.id && !rows?.some(row => row.id === ref)));
      if (selected) checkoutStore.selectCommit(replacement);
      open = false;
      await tick();
      if (document.activeElement === document.body || (selected && document.activeElement?.matches('.commit-row'))) {
        document.querySelector<HTMLElement>('.history-view .commit-row.selected, .history-view .clear-all')?.focus();
      }
      toasts.notify('History rewritten. Previous tip saved in History backups.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      await checkoutStore.refreshAfterOperation(checkout);
      if (operation === 'drop' && checkoutStore.id === checkout && checkoutStore.action?.operation === 'rebase') {
        open = false;
        toasts.notify('Rebase paused while dropping the commit. Review Local Changes.', 'warning');
      } else {
        plan = null;
      }
    } finally { busy = false; }
    await tick();
    if (open && error) document.getElementById(retryId)?.focus();
  }
</script>

<Modal title={rewriteLabels[operation]} subtitle={ref.slice(0, 12)} bind:open {busy} {error}>
  {#if busy && !plan}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if plan?.eligible}
    {#if operation === 'drop' && !plan.canDrop}<Verdict tone="warn">The initial commit can't be dropped here</Verdict>
    {:else if operation === 'squash' && (plan.count ?? 0) < 2}<Verdict tone="warn">Choose an older commit to squash through HEAD</Verdict>
    {:else}
      <Verdict tone={operation === 'drop' ? 'danger' : 'warn'} note={`The old tip ${plan.head?.slice(0, 10)} is saved in History backups.`}>
        {operation === 'squash' ? `Combines ${plan.count} commits into one` : `Rewrites ${plural(plan.count ?? 0, 'commit')}`} on {plan.branch?.replace(/^refs\/heads\//, '')}
      </Verdict>
      {#if operation === 'squash' && plan.rows}
        <ol class="confirm-list" aria-label="Commits to combine, oldest first" use:scrollable={plan.head ?? ''}>
          {#each plan.rows as row}
            <li><code title={row.id}>{row.id.slice(0, 10)}</code><span>{row.subject || '(no commit message)'}</span></li>
          {/each}
        </ol>
      {/if}
      {#if operation === 'drop'}
        <p class="hint">Drops <code>{ref.slice(0, 10)}</code> · {plan.message?.split('\n')[0] || '(no commit message)'}</p>
      {:else}<label>Commit message<textarea bind:this={editor} rows="6" bind:value={message} disabled={busy}></textarea></label>{/if}
    {/if}
  {:else if plan}
    <Verdict tone="warn">{plan.reason}</Verdict>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    {#if !plan && error}<Button id={retryId} onclick={() => review(!!message)} disabled={busy}>Review again</Button>{/if}
    <Button onclick={apply} variant={operation === 'drop' ? 'danger' : 'primary'} disabled={busy || !ready}>{rewriteLabels[operation]}</Button>
  {/snippet}
</Modal>

<style>
  .confirm-list { max-height: min(24vh, 12rem); overflow: auto; }
  .confirm-list code { color: var(--color-muted); }
  .confirm-list span { overflow-wrap: anywhere; }
</style>
