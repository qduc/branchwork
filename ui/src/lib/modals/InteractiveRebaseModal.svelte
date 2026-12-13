<script lang="ts">
  import { moveCommit } from './moveCommit';
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import Verdict from '../components/ui/Verdict.svelte'; import { plural } from '../text';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { RewriteInfo } from '../types/git';
  type Row = { id: string; subject: string; action: string; message?: string; loadingMessage?: boolean };
  let { open = $bindable(false), target = '' }: { open?: boolean; target?: string } = $props();
  let ref = $state('HEAD'); let plan = $state<RewriteInfo | null>(null); let rows = $state<Row[]>([]); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  let reviewedRef = $state(''); let reviewedCheckout = $state('');
  const ready = $derived(!!plan?.eligible && ref === reviewedRef && checkoutStore.id === reviewedCheckout);
  const changed = $derived(rows.some((row, index) => row.action !== 'pick' || row.id !== plan?.rows?.[index]?.id));
  const valid = $derived.by(() => {
    let kept = false;
    for (const row of rows) {
      if (row.action === 'pick' || row.action === 'reword') kept = true;
      if ((row.action === 'fixup' || row.action === 'squash') && !kept) return false;
      if (row.action === 'reword' && (row.loadingMessage || !row.message?.trim())) return false;
    }
    return kept;
  });
  $effect(() => { if (open) untrack(() => { ref = target || checkoutStore.activeCommit?.id || checkoutStore.status?.head || ''; if (ref) void review(); }); });
  async function review() {
    const previous = plan;
    const previousRows = rows;
    const requestedRef = ref;
    const checkout = checkoutStore.id;
    loading = true;
    error = '';
    plan = null;
    rows = [];
    try {
      plan = await client.rewrite<RewriteInfo>({ op: 'sequence', ref: requestedRef });
      reviewedRef = requestedRef;
      reviewedCheckout = checkout;
      // Keep the edited order and messages only when the entire range still matches.
      const unchanged = plan.eligible && plan.head === previous?.head && plan.branch === previous?.branch &&
        plan.rows?.[0]?.id === previous?.rows?.[0]?.id;
      rows = unchanged ? previousRows : (plan.rows ?? []).map(row => ({ ...row }));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  async function fillMessage(row: Row) {
    if (row.action !== 'reword' || row.message !== undefined || row.loadingMessage) return;
    row.loadingMessage = true;
    try {
      row.message = (await client.runAction<{ message: string }>('resolve', { ref: row.id })).message;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      row.loadingMessage = false;
    }
  }

  async function apply() {
    if (busy || !ready || !plan?.eligible || !plan.head || !plan.branch || !valid || !changed) return;
    const checkout = reviewedCheckout;
    const actionClient = new BranchworkClient(checkout);
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      const body = rows.map(row => `${row.action} ${row.id}${row.action === 'reword' ? ` ${encodeURIComponent(row.message ?? '')}` : ''}`).join('\n');
      const result = await actionClient.rewrite<{paused:boolean}>({ op: 'sequence', ref: plan.rows?.[0]?.id || ref, head: plan.head, branch: plan.branch }, body);
      if (checkoutStore.id === checkout) open = false;
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (checkoutStore.id !== checkout) return;
      toasts.notify(result.paused ? 'Rebase paused on a conflict.' : 'Interactive rebase complete. Previous tip saved in History backups.', result.paused ? 'warning' : 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      reviewedRef = '';
      await checkoutStore.refreshAfterOperation(checkout);
    }
    finally { busy = false; }
  }
</script>
<Modal title="Plan interactive rebase" subtitle={checkoutStore.repositoryLabel} size="xl" bind:open busy={busy || loading} {error}>
  <div class="field-row">
    <label>Starting commit<input bind:value={ref} disabled={busy || loading} onkeydown={(event) => { if (event.key === 'Enter' && ref) void review(); }} /></label>
    <Button onclick={review} disabled={busy || loading || !ref}>Review range</Button>
  </div>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if plan?.eligible && ready}
    <Verdict tone="info">Replays {plural(rows.length, 'commit')} on {plan.branch?.replace(/^refs\/heads\//, '')} in this order
      {#snippet detail()}The old tip is saved in History backups.{/snippet}
    </Verdict>
    {#if !valid}<Verdict tone="warn">Keep at least one commit. Squash and Fixup need an earlier commit to fold into. Reword needs a message.</Verdict>{/if}
    <ol class="plan-list">
      {#each rows as row, index (row.id)}
        <li>
          <div class="inline"><code>{row.id.slice(0,10)}</code> <strong>{row.subject}</strong></div>
          <label>Action
            <select aria-label={`Action for ${row.subject} (${row.id.slice(0,10)})`} value={row.action} disabled={busy}
              onchange={(event) => { row.action = event.currentTarget.value; void fillMessage(row); }}>
              <option value="pick">Pick</option>
              <option value="reword">Reword</option>
              <option value="squash">Squash</option>
              <option value="fixup">Fixup</option>
              <option value="drop">Drop</option>
            </select>
          </label>
          {#if row.action === 'reword'}
            <label>Commit message<textarea bind:value={row.message} rows="3" disabled={busy || row.loadingMessage}></textarea></label>
          {/if}
          <div class="inline">
            <Button size="sm" variant="ghost" onclick={event => void moveCommit(rows, index, -1, event)} disabled={busy || index === 0}>Up</Button>
            <Button size="sm" variant="ghost" onclick={event => void moveCommit(rows, index, 1, event)} disabled={busy || index === rows.length - 1}>Down</Button>
          </div>
        </li>
      {/each}
    </ol>
  {:else if plan && !error && ref !== reviewedRef}<Verdict tone="warn">Review the new starting commit before applying the rebase.</Verdict>
  {:else if plan && ref === reviewedRef}<Verdict tone="warn">{plan.reason}</Verdict>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !ready || !valid || !changed}>Apply rebase</Button>{/snippet}
</Modal>

<style>
  .plan-list li > div:first-child { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
  .plan-list li > label:has(textarea) { flex: 1 1 220px; }
</style>
