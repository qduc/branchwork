<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import Verdict from '../components/ui/Verdict.svelte'; import { plural } from '../text'; import IconButton from '../components/ui/IconButton.svelte'; import { RefreshCw } from '@lucide/svelte'; import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte';
  type Cleanup = { head: string; currentRef: string; branches: Array<{ref: string; name: string; oid: string; upstream: string; date: string; subject: string}> };
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let snapshot = $state<Cleanup | null>(null); let selected = $state<string[]>([]); let query = $state(''); let reviewing = $state(false); let loading = $state(false); let busy = $state(false); let error = $state(''); let receipt = $state<{deleted: string[]; failed: Array<{ref:string; error:string}>} | null>(null);
  const client = $derived(new BranchworkClient(checkoutStore.id));
  let reviewedCheckout = $state('');
  $effect(() => { if (open) untrack(() => void load()); });
  async function load() { loading = true; error = ''; selected = []; reviewing = false; receipt = null; snapshot = null; reviewedCheckout = checkoutStore.id; try { snapshot = await client.runAction<Cleanup>('cleanup-branches'); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  async function remove() {
    if (!snapshot || reviewedCheckout !== checkoutStore.id) return;
    const checkout = reviewedCheckout;
    busy = true;
    error = '';
    try {
      const body = snapshot.branches.filter(branch => selected.includes(branch.ref)).flatMap(branch => [branch.ref, branch.oid]).join('\0');
      receipt = await new BranchworkClient(checkout).runAction<typeof receipt>('cleanup-branches', { head: snapshot.head, currentRef: snapshot.currentRef }, body);
      reviewing = false;
      selected = [];
      snapshot = null;
      await checkoutStore.refreshAfterOperation(checkout);
      if (checkoutStore.id === checkout && receipt) toasts.notify(`Deleted ${receipt.deleted.length} branches.`, receipt.failed.length ? 'warning' : 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Clean up merged branches" subtitle={`${checkoutStore.status?.repo ?? ''}${snapshot ? ` · ${snapshot.currentRef.replace('refs/heads/', '') || 'Detached HEAD'}` : ''}`} bind:open busy={busy || loading} {error}>
  {#if receipt}
    <Verdict tone={receipt.failed.length ? 'warn' : 'ok'}>Deleted {plural(receipt.deleted.length, 'branch', 'branches')}</Verdict>
    {#if receipt.failed.length}<ul class="hint">{#each receipt.failed as failure}<li><strong>{failure.ref}</strong>: {failure.error}</li>{/each}</ul>{/if}
  {/if}
  {#if !reviewing && !receipt}
    <SearchInput bind:value={query} label="Find branches to clean up" />
    <div class="workflow-list">{#each (snapshot?.branches ?? []).filter(branch => `${branch.name} ${branch.subject} ${branch.upstream}`.toLowerCase().includes(query.toLowerCase())) as branch}<label><input type="checkbox" bind:group={selected} value={branch.ref} disabled={selected.length >= 25 && !selected.includes(branch.ref)} /><span><strong>{branch.name}</strong><small>{[branch.date, branch.subject, branch.upstream && `Tracks ${branch.upstream}`].filter(Boolean).join(' · ')}</small></span></label>{:else}<p class="empty-inline">{loading ? 'Finding merged branches…' : 'No merged branches match.'}</p>{/each}</div>
    <p class="hint">Branches checked out in a worktree aren't listed.</p>
  {:else if reviewing}
    <ul class="workflow-list confirm-list">{#each (snapshot?.branches ?? []).filter(branch => selected.includes(branch.ref)) as branch}<li><strong>{branch.name}</strong><code class="row-tag">{branch.oid.slice(0, 10)}</code></li>{/each}</ul>
    <Verdict tone="danger">Deletes {plural(selected.length, 'local branch', 'local branches')}
      {#snippet detail()}Each is merged into the reviewed checkout.{/snippet}
    </Verdict>
  {/if}
  {#snippet utility()}
    {#if reviewing}<Button variant="ghost" onclick={() => reviewing = false} disabled={busy}>Back</Button>
    {:else}<IconButton label="Refresh" onclick={load} disabled={loading || busy}><RefreshCw size={14} /></IconButton>{/if}
  {/snippet}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>{receipt && !reviewing ? 'Close' : 'Cancel'}</Button>
    {#if reviewing}<Button onclick={remove} variant="danger" disabled={busy}>Delete {plural(selected.length, 'branch', 'branches')}</Button>
    {:else}<Button onclick={() => reviewing = true} variant="primary" disabled={!selected.length || loading}>Review deletion ({selected.length})</Button>{/if}
  {/snippet}
</Modal>
