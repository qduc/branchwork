<script lang="ts">
  import { moveCommit } from './moveCommit';
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import Verdict from '../components/ui/Verdict.svelte'; import { plural } from '../text';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { saveNativePatchSeries, isNative } from '../api/transport'; import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false), target = '', initialOperation = 'cherry-pick-series' }: {
    open?: boolean; target?: string; initialOperation?: string
  } = $props();
  type Commit = { oid: string; subject: string }; type Preview = { head: string; currentRef: string; destinationOid?: string; commits: Commit[]; suggested: boolean };
  let ids = $state(''); let operation = $state('cherry-pick-series'); let destination = $state(''); let ordered = $state<Commit[]>([]); let preview = $state<Preview | null>(null); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  const request = $derived({
    operation,
    checkout: checkoutStore.id,
    commits: ids.split(/[,\s]+/).filter(Boolean).join(','),
    destination: operation === 'cherry-pick-to-branch' && destination ? `refs/heads/${destination}` : undefined
  });
  let reviewed = $state<typeof request | null>(null);
  const ready = $derived(!!preview && reviewed?.operation === request.operation &&
    reviewed?.checkout === request.checkout && reviewed?.commits === request.commits && reviewed?.destination === request.destination);
  $effect(() => {
    if (open) untrack(() => {
      ids = target || checkoutStore.activeCommit?.id || '';
      operation = initialOperation;
      if (target.includes(',')) void review();
    });
  });

  async function review() {
    if (busy || loading) return;
    const selected = request;
    loading = true;
    error = '';
    preview = null;
    try {
      preview = await client.runAction<Preview>(selected.operation, {
        commits: selected.commits,
        destination: selected.destination,
        order: 'dependency'
      });
      ordered = [...preview.commits];
      reviewed = selected;
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function apply() {
    if (busy || !ready || !preview || !reviewed) return;
    const { operation, destination, checkout } = reviewed;
    const actionClient = new BranchworkClient(checkout);
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true; error = '';
    const commits = ordered.map(row => row.oid).join(',');
    try {
      if (operation === 'export-series') {
        if (isNative()) { if (!(await saveNativePatchSeries(checkout, commits.split(',')))) return; }
        else {
          const response = await actionClient.downloadBinary('action', { op: 'export-series', commits, mode: 'download' });
          if (!response.ok) throw new Error((await response.text()) || response.statusText);
          const url = URL.createObjectURL(await response.blob()); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'patch-series.mbox'; anchor.click(); URL.revokeObjectURL(url);
        }
      } else {
        const result = await actionClient.runAction<{ paused?: boolean; warning?: string }>(operation, { commits, head: preview.head, currentRef: preview.currentRef, destination, destinationOid: preview.destinationOid }, '');
        if (result.paused || result.warning) {
          if (checkoutStore.id === checkout) {
            open = false;
            toasts.notify(result.warning || 'Series paused on a conflict. Review Local Changes.', 'warning');
          }
          await checkoutStore.refreshAfterOperation(checkout);
          return;
        }
        await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      }
      if (checkoutStore.id !== checkout) return;
      open = false;
      toasts.notify(operation === 'export-series' ? 'Patch series exported.' : 'Commit series completed.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      if (operation !== 'export-series') {
        preview = null;
        await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      }
    }
    finally { busy = false; }
  }
</script>
<Modal title="Batch commit actions" subtitle={`${checkoutStore.repositoryLabel ?? ''} · ${checkoutStore.status?.branch ?? ''}`} size="lg" bind:open busy={busy || loading} {error}>
  <div class="field-row">
    <label>Operation<select bind:value={operation} disabled={busy}><option value="cherry-pick-series">Cherry-pick selected commits</option><option value="cherry-pick-to-branch">Cherry-pick to another branch</option><option value="revert-series">Revert selected commits</option><option value="export-series">Export patch series</option></select></label>
    {#if operation === 'cherry-pick-to-branch'}<label>Destination branch<select bind:value={destination} disabled={busy}><option value="">Choose a local branch</option>{#each checkoutStore.localBranches.filter(branch => branch !== checkoutStore.status?.branch) as branch}<option value={branch}>{branch}</option>{/each}</select></label>{/if}
  </div>
  <div class="field-group">
    <label>Full commit IDs (space or comma separated)<textarea bind:value={ids} rows="2" disabled={busy}></textarea></label>
    <div class="inline"><span class="hint">{operation === 'cherry-pick-to-branch' ? '1–50' : '2–50'} commits</span><Button onclick={review} disabled={busy || loading || !request.commits || (operation === 'cherry-pick-to-branch' && !destination)}>Review series</Button></div>
  </div>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if preview && ready}
    <Verdict tone="info">{operation === 'export-series' ? 'Exports' : operation === 'revert-series' ? 'Reverts' : 'Applies'} {plural(ordered.length, 'commit')} {#if operation !== 'export-series'}on {preview.destinationOid ? destination : preview.currentRef?.replace(/^refs\/heads\//, '') || 'detached HEAD'} at <code>{(preview.destinationOid || preview.head).slice(0, 10)}</code>{/if} in this order
      {#snippet detail()}{preview?.suggested ? 'Ordered by ancestry. Reorder if needed.' : 'Git uses the order shown.'}{/snippet}
    </Verdict>
    <ol class="plan-list">{#each ordered as row,index (row.oid)}<li><span>{row.subject} <code>{row.oid.slice(0,10)}</code></span><span class="inline"><Button size="sm" variant="ghost" onclick={event => void moveCommit(ordered, index, -1, event)} disabled={busy || index===0}>Up</Button><Button size="sm" variant="ghost" onclick={event => void moveCommit(ordered, index, 1, event)} disabled={busy || index===ordered.length-1}>Down</Button></span></li>{/each}</ol>
  {:else if preview}<Verdict tone="warn">The selection changed. Review the series again.</Verdict>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !ready}>{operation === 'export-series' ? (isNative() ? 'Save mbox…' : 'Download patch series') : 'Run series'}</Button>{/snippet}
</Modal>

<style>
  .plan-list li > span:first-child { flex: 1 1 180px; overflow-wrap: anywhere; }
</style>
