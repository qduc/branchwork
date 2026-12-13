<script lang="ts">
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
  async function review() { loading = true; error = ''; plan = null; const requestedRef = ref; const checkout = checkoutStore.id; rows = []; try { plan = await client.rewrite<RewriteInfo>({ op: 'sequence', ref: requestedRef }); reviewedRef = requestedRef; reviewedCheckout = checkout; rows = (plan.rows ?? []).map(row => ({ ...row })); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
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

  function move(index: number, step: number) { const next = index + step; if (next < 0 || next >= rows.length) return; [rows[index], rows[next]] = [rows[next], rows[index]]; rows = [...rows]; }
  async function apply() {
    if (!ready || !plan?.eligible || !plan.head || !plan.branch || !valid || !changed) return;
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
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Plan interactive rebase" subtitle={checkoutStore.status?.repo} size="xl" bind:open busy={busy || loading} {error}>
  <div class="field-row">
    <label>Starting commit<input bind:value={ref} disabled={busy || loading} onkeydown={(event) => { if (event.key === 'Enter' && ref) void review(); }} /></label>
    <Button onclick={review} disabled={busy || loading || !ref}>Review range</Button>
  </div>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if plan?.eligible && ready}
    <Verdict tone="info">Replays {plural(rows.length, 'commit')}, oldest first
      {#snippet detail()}The old tip is saved in History backups.{/snippet}
    </Verdict>
    <ol class="plan-list">{#each rows as row, index}<li><div class="inline"><code>{row.id.slice(0,10)}</code> <strong>{row.subject}</strong></div><label>Action<select value={row.action} onchange={(event) => { row.action = event.currentTarget.value; void fillMessage(row); }} disabled={busy}><option value="pick">Pick</option><option value="reword">Reword</option><option value="squash">Squash</option><option value="fixup">Fixup</option><option value="drop">Drop</option></select></label>{#if row.action === 'reword'}<label>Commit message<textarea bind:value={row.message} rows="3" disabled={busy || row.loadingMessage}></textarea></label>{/if}<div class="inline"><Button size="sm" variant="ghost" onclick={() => move(index,-1)} disabled={busy || index === 0}>Up</Button><Button size="sm" variant="ghost" onclick={() => move(index,1)} disabled={busy || index === rows.length - 1}>Down</Button></div></li>{/each}</ol>
  {:else if plan && ref === reviewedRef}<Verdict tone="warn">{plan.reason}</Verdict>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !ready || !valid || !changed}>Apply rebase</Button>{/snippet}
</Modal>
