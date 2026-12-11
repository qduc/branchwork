<script lang="ts">
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { saveNativePatchSeries, isNative } from '../api/transport'; import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  type Commit = { oid: string; subject: string }; type Preview = { head: string; currentRef: string; destinationOid?: string; commits: Commit[]; suggested: boolean };
  let ids = $state(''); let operation = $state('cherry-pick-series'); let destination = $state(''); let ordered = $state<Commit[]>([]); let preview = $state<Preview | null>(null); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open && checkoutStore.activeCommit) ids = checkoutStore.activeCommit.id; });
  async function review() { loading = true; error = ''; preview = null; try { preview = await client.runAction<Preview>(operation, { commits: ids.split(/[,\s]+/).filter(Boolean).join(','), order: 'dependency', ...(operation === 'cherry-pick-to-branch' ? { destination: `refs/heads/${destination}` } : {}) }); ordered = [...preview.commits]; } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  function move(index: number, step: number) { const target = index + step; if (target < 0 || target >= ordered.length) return; [ordered[index], ordered[target]] = [ordered[target], ordered[index]]; ordered = [...ordered]; }
  async function apply() {
    if (!preview) return; busy = true; error = '';
    const commits = ordered.map(row => row.oid).join(',');
    try {
      if (operation === 'export-series') {
        if (isNative()) { if (!(await saveNativePatchSeries(checkoutStore.id, commits.split(',')))) return; }
        else {
          const response = await client.downloadBinary('action', { op: 'export-series', commits, mode: 'download' });
          if (!response.ok) throw new Error((await response.text()) || response.statusText);
          const url = URL.createObjectURL(await response.blob()); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'patch-series.mbox'; anchor.click(); URL.revokeObjectURL(url);
        }
      } else {
        const result = await client.runAction<{paused:boolean}>(operation, { commits, head: preview.head, currentRef: preview.currentRef, ...(operation === 'cherry-pick-to-branch' ? { destination: `refs/heads/${destination}`, destinationOid: preview.destinationOid } : {}) }, '');
        if (result.paused) toasts.notify('Series paused on a conflict. Review Local Changes.', 'warning');
        await checkoutStore.refresh();
      }
      open = false; toasts.notify(operation === 'export-series' ? 'Patch series exported.' : 'Commit series completed.', 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Batch commit actions" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={busy || loading} {error}>
  <label>Operation<select bind:value={operation}><option value="cherry-pick-series">Cherry-pick selected commits</option><option value="cherry-pick-to-branch">Cherry-pick to another branch</option><option value="revert-series">Revert selected commits</option><option value="export-series">Export patch series</option></select></label>
  {#if operation === 'cherry-pick-to-branch'}<label>Destination branch<select bind:value={destination}><option value="">Choose a local branch</option>{#each checkoutStore.branches.filter(branch => branch !== checkoutStore.status?.branch) as branch}<option value={branch}>{branch}</option>{/each}</select></label>{/if}
  <label>Full commit IDs (space or comma separated)<textarea bind:value={ids} rows="4"></textarea></label><Button onclick={review} disabled={loading || !ids.trim()}>Review series</Button>
  {#if preview}<p>{preview.suggested ? 'Suggested order follows commit ancestry.' : 'Git will use the displayed order.'}</p><ol>{#each ordered as row,index}<li><span>{row.subject} <code>{row.oid.slice(0,10)}</code></span><Button onclick={() => move(index,-1)} disabled={index===0}>Up</Button><Button onclick={() => move(index,1)} disabled={index===ordered.length-1}>Down</Button></li>{/each}</ol>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !preview || (operation === 'cherry-pick-to-branch' && !destination)}>{operation === 'export-series' ? (isNative() ? 'Save mbox…' : 'Download patch series') : 'Run series'}</Button>{/snippet}
</Modal>
