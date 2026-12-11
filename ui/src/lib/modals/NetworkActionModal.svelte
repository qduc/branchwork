<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { NetworkReview } from '../types/git';
  let { open = $bindable(false), view = 'sync' }: { open?: boolean; view?: string } = $props();
  let review = $state<NetworkReview | null>(null);
  let operation = $state('fetch');
  let checkoutName = $state('');
  let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load() {
    const ref = checkoutStore.status?.currentRef;
    if (!ref) return;
    loading = true; error = '';
    try {
      review = await client.networkReview(ref, true);
      checkoutName = review.branch;
      operation = view.startsWith('outgoing') && review.push ? 'push' : view === 'incoming' && review.update ? 'update' : review.fetch ? 'fetch' : 'push';
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); review = null; }
    finally { loading = false; }
  }
  const available = $derived(review ? [
    ['fetch', review.fetch], ['update', review.update], ['pull-rebase', review['pull-rebase']], ['pull-merge', review['pull-merge']],
    ['push', review.push], ['push-lease', review['push-lease']], ['switch-update', review['switch-update']], ['switch-rebase', review['switch-rebase']]
  ].filter(([, value]) => value).map(([value]) => String(value)) : []);
  async function run() {
    if (!review || !checkoutStore.status?.currentRef) return;
    busy = true; error = '';
    try {
      const result = await client.network<{ok?: boolean; paused?: boolean; message?: string}>({
        op: operation, ref: checkoutStore.status.currentRef, head: review.head, oid: review.oid, ticket: review.ticket,
        expectedUpstream: review.upstreamOid
      }, operation === 'checkout' ? checkoutName : '');
      await checkoutStore.refresh();
      if (result.paused) toasts.notify(result.message || 'Operation paused for conflict review.', 'warning');
      else toasts.notify(result.message || `${operation} completed.`, 'success');
      open = false;
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Synchronize repository" subtitle={`${checkoutStore.status?.repo ?? ''} · ${review?.remote ? `${review.remote}/${review.branch}` : checkoutStore.status?.branch ?? ''}`} bind:open busy={loading || busy} {error}>
  {#if review}
    <p>{review.counts ? `${review.counts.ahead} outgoing · ${review.counts.behind} incoming.` : `Local tip ${review.oid.slice(0,10)}.`}</p>
    <label>Remote action<select bind:value={operation}>{#each available as op}<option value={op}>{op === 'pull-rebase' ? 'Pull with rebase' : op === 'pull-merge' ? 'Pull with merge' : op === 'push-lease' ? 'Force push with lease' : op.replace('-', ' ')}</option>{/each}</select></label>
    <p class="muted">The exact branch tip, checkout state, upstream and remote ticket from this review are sent back to Git. If any of them changed, the backend rejects the operation.</p>
  {:else if !loading}<p>Load a tracked branch review from the current checkout.</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={load} disabled={busy || loading}>Review again</Button><Button variant="primary" onclick={run} disabled={busy || loading || !review || !available.includes(operation)}>{busy ? 'Working…' : 'Run action'}</Button>{/snippet}
</Modal>
