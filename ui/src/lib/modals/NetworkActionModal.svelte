<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { NetworkReview } from '../types/git';

  let { open = $bindable(false), onsettings }: { open?: boolean; onsettings: () => void } = $props();
  let client: BranchworkClient;
  let reviewed = $state<{ ref: string; review: NetworkReview } | null>(null);
  let operation = $state('');
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  const review = $derived(reviewed?.review);
  const labels = {
    fetch: 'Fetch',
    update: 'Fast-forward from upstream',
    'pull-rebase': 'Pull with rebase',
    'pull-merge': 'Pull with merge',
    push: 'Push',
    'push-lease': 'Force push with lease'
  } as const;
  type Operation = keyof typeof labels;
  const available = $derived((Object.keys(labels) as Operation[]).filter(op => review?.[op]));
  const destination = $derived(review?.remote ? `${review.remote}/${review.branch}` : '');

  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    void load();
  });

  async function load() {
    const ref = checkoutStore.status?.currentRef;
    reviewed = null;
    error = '';
    if (!ref) return;
    loading = true;
    try {
      reviewed = { ref, review: await client.networkReview(ref, true) };
      operation = available[0] ?? '';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  async function run() {
    if (!reviewed || !available.includes(operation as Operation) || busy || loading || client.checkout !== checkoutStore.id) return;
    const { ref, review } = reviewed;
    if (checkoutStore.status?.currentRef !== ref) {
      error = 'The checked-out branch changed. Review the remote action again.';
      reviewed = null;
      return;
    }
    busy = true;
    error = '';
    try {
      const request = client.network<{ ok?: boolean; paused?: boolean; message?: string }>({
        op: operation, ref, head: review.head, oid: review.oid, ticket: review.ticket, expectedUpstream: review.upstreamOid
      }, '');
      const result = await checkoutStore.trackNetworkProgress(client.checkout, request);
      if (client.checkout === checkoutStore.id) await checkoutStore.refresh();
      if (result.paused) toasts.notify(result.message || 'Operation paused for conflict review.', 'warning');
      else toasts.notify(result.message || `${labels[operation as Operation]} completed.`, 'success');
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>

<Modal title="Synchronize repository" subtitle={`${checkoutStore.status?.repo ?? ''} · ${destination || checkoutStore.status?.branch || ''}`} bind:open busy={loading || busy} {error}>
  {#if review && available.length}
    <p>{review.counts ? `${review.counts.ahead} outgoing · ${review.counts.behind} incoming.` : `Local tip ${review.oid.slice(0, 10)}.`}</p>
    <label>Remote action<select bind:value={operation} disabled={busy || loading}>
      {#each available as op (op)}<option value={op}>{labels[op]}</option>{/each}
    </select></label>
    {#if operation === 'push-lease'}<p>Replace the remote branch at <code>{review.upstreamOid.slice(0, 10)}</code> with <code>{review.oid.slice(0, 10)}</code>.</p>{/if}
  {:else if !loading && !error}
    <p>{checkoutStore.status?.currentRef ? 'Configure an upstream for this branch to synchronize it.' : 'Check out a local branch to synchronize it.'}</p>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    <Button onclick={onsettings} disabled={busy || loading}>Remotes</Button>
    <Button onclick={load} disabled={busy || loading}>Review again</Button>
    <Button variant={operation === 'push-lease' ? 'danger' : 'primary'} onclick={run} disabled={busy || loading || !available.includes(operation as Operation)}>{busy ? 'Working…' : 'Run action'}</Button>
  {/snippet}
</Modal>
