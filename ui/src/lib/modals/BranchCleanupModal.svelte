<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import SearchInput from '../components/ui/SearchInput.svelte';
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
<Modal title="Clean up merged branches" subtitle={`${checkoutStore.status?.repo ?? ''}${snapshot ? ` · ${snapshot.currentRef.replace('refs/heads/', '') || 'Detached HEAD'}` : ''}`} size="lg" bind:open busy={busy || loading} {error}>
  {#if receipt}<p>Deleted {receipt.deleted.length} {receipt.deleted.length === 1 ? 'branch' : 'branches'}.</p>{#if receipt.failed.length}<ul>{#each receipt.failed as failure}<li><strong>{failure.ref}</strong>: {failure.error}</li>{/each}</ul>{/if}{/if}
  {#if !reviewing && !receipt}
    <p class="muted">Branches checked out in any worktree are excluded.</p><SearchInput bind:value={query} label="Find branches to clean up" />
    <div class="workflow-list">{#each (snapshot?.branches ?? []).filter(branch => `${branch.name} ${branch.subject} ${branch.upstream}`.toLowerCase().includes(query.toLowerCase())) as branch}<label><input type="checkbox" bind:group={selected} value={branch.ref} disabled={selected.length >= 25 && !selected.includes(branch.ref)} /><span><strong>{branch.name}</strong><small>{[branch.date, branch.subject, branch.upstream && `Tracks ${branch.upstream}`].filter(Boolean).join(' · ')}</small></span></label>{:else}<p class="empty-inline">{loading ? 'Finding merged branches…' : 'No merged branches match.'}</p>{/each}</div>
  {:else if reviewing}<h3>Delete these local branches?</h3><p>The selected branches are merged into the reviewed checkout. The backend verifies each branch ref and checkout token again.</p><ul>{#each (snapshot?.branches ?? []).filter(branch => selected.includes(branch.ref)) as branch}<li><strong>{branch.name}</strong> <code>{branch.oid.slice(0,10)}</code></li>{/each}</ul>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Close</Button>{#if reviewing}<Button onclick={() => reviewing = false} disabled={busy}>Back</Button><Button onclick={remove} variant="danger" disabled={busy}>Delete {selected.length} branches</Button>{:else}<Button onclick={load} disabled={loading || busy}>Refresh</Button><Button onclick={() => reviewing = true} variant="danger" disabled={!selected.length || loading}>Review deletion ({selected.length})</Button>{/if}{/snippet}
</Modal>
