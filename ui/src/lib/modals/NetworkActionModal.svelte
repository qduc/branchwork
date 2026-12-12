<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import RevisionReview from './RevisionReview.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { NetworkReview } from '../types/git';

  let { open = $bindable(false), initialAction, onsettings, onpull }: {
    open?: boolean;
    initialAction?: 'pull' | 'push';
    onsettings: () => void;
    onpull?: () => void;
  } = $props();
  let reviewed = $state<{ checkout: string; ref: string; review: NetworkReview } | null>(null);
  let operation = $state<Operation | ''>('');
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let reviewRequest = 0;
  const review = $derived(reviewed?.review);
  const labels = {
    fetch: 'Fetch',
    update: 'Fast-forward only',
    'pull-merge': 'Pull with merge',
    'pull-rebase': 'Pull with rebase',
    push: 'Push',
    'push-lease': 'Force push with lease'
  } as const;
  type Operation = keyof typeof labels;
  const syncActions: Operation[] = ['fetch', 'update', 'pull-rebase', 'pull-merge', 'push', 'push-lease'];
  const pullActions: Operation[] = ['update', 'pull-merge', 'pull-rebase'];
  const pushBehind = $derived(initialAction === 'push' && (review?.counts?.behind ?? 0) > 0);
  const available = $derived((initialAction === 'pull' ? pullActions : initialAction === 'push' ? ['push'] as const : syncActions)
    .filter(op => review?.current && review[op]));
  const current = $derived(!!reviewed && reviewed.checkout === checkoutStore.id && reviewed.ref === checkoutStore.status?.currentRef
    && (!checkoutStore.status?.head || reviewed.review.oid === checkoutStore.status.head));
  const destination = $derived(review?.remote && review.branch ? `${review.remote}/${review.branch}` : '');
  const title = $derived(initialAction === 'pull' ? 'Pull' : initialAction === 'push' ? 'Push' : 'Synchronize repository');
  const canRun = $derived(current && !busy && !loading && !!operation && available.includes(operation) && !pushBehind);
  const pushing = $derived(initialAction === 'push' || operation === 'push' || operation === 'push-lease');
  const remoteEndpoint = $derived(pushing ? review?.pushUrl : review?.fetchUrl);
  const currentRef = $derived(checkoutStore.status?.currentRef);

  $effect(() => {
    const checkout = checkoutStore.id;
    const ref = currentRef;
    const action = initialAction;
    if (!open) return;
    untrack(() => void load(checkout, ref, action));
    return () => { reviewRequest++; };
  });

  async function load(checkout = checkoutStore.id, ref = checkoutStore.status?.currentRef, action = initialAction) {
    const request = ++reviewRequest;
    const isCurrent = () => open && request === reviewRequest && checkout === checkoutStore.id;
    reviewed = null;
    error = '';
    operation = '';
    loading = Boolean(checkout && ref);
    if (!checkout || !ref) return;
    try {
      const snapshot = await new BranchworkClient(checkout).networkReview(ref, true);
      if (!isCurrent()) return;
      if (ref !== checkoutStore.status?.currentRef || snapshot.head !== `${ref}@${snapshot.oid}`) {
        throw new Error('The checked-out branch changed. Review the remote action again.');
      }
      reviewed = { checkout, ref, review: snapshot };
      // A known divergence calls for an explicit choice of integration strategy.
      if (action !== 'pull' || !snapshot.counts?.ahead || !snapshot.counts.behind) {
        operation = available[0] ?? '';
      }
    } catch (cause) {
      if (isCurrent()) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (isCurrent()) loading = false;
    }
  }

  async function reviewAgain() {
    const request = ++reviewRequest;
    const checkout = checkoutStore.id;
    loading = true;
    await checkoutStore.refresh();
    if (request === reviewRequest && open && checkout === checkoutStore.id) await load();
  }

  async function run(action: Operation, reviewAfterFetch = false) {
    if (!reviewed || !current || busy || loading || !reviewed.review[action]) return;
    const { ref, review } = reviewed;
    const checkout = checkoutStore.id;
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      const pulls = pullActions.includes(action);
      const request = new BranchworkClient(checkout).network<{
        ok?: boolean; paused?: boolean; message?: string; reviewedUpstreamChanged?: boolean;
      }>({
        op: action, ref, head: review.head, oid: review.oid, ticket: review.ticket, expectedUpstream: review.upstreamOid || (action === 'push' ? 'missing' : undefined),
        reviewedUpstream: pulls ? review.upstreamOid || 'missing' : undefined
      }, '');
      const result = await checkoutStore.trackNetworkProgress(checkout, request);
      if ((result.ok && (action === 'fetch' || pulls)) || result.reviewedUpstreamChanged) {
        window.dispatchEvent(new CustomEvent('branchwork:fetched', { detail: { checkout, ref } }));
      }
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (!open || checkout !== checkoutStore.id) return;
      if (reviewAfterFetch || result.reviewedUpstreamChanged) {
        await load();
        if (result.reviewedUpstreamChanged && open && checkout === checkoutStore.id && !error) {
          error = result.message || 'The upstream changed. Review the fetched commits before pulling again.';
        }
        return;
      }
      if (result.paused) toasts.notify(result.message || 'Operation paused for conflict review.', 'warning');
      else toasts.notify(result.message || `${labels[action]} completed.`, 'success');
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
    } finally {
      busy = false;
    }
  }
</script>

<Modal {title} subtitle={`${checkoutStore.status?.repo ?? ''} · ${checkoutStore.status?.branch || 'Detached HEAD'}`} size="xl" bind:open {busy} {error}>
  {#if loading}
    <p role="status">Reviewing branch tracking…</p>
  {:else if reviewed && !current}
    <p>The checked-out branch changed. Review the remote action again.</p>
  {:else if review && available.length}
    <p>{initialAction === 'push' ? 'Push to' : initialAction === 'pull' ? 'Pull from' : 'Upstream'} <code>{destination}</code></p>
    {#if review.counts}
      <p>{review.counts.ahead} outgoing · {review.counts.behind} incoming as of the last fetch.</p>
    {:else}
      <p>Local tip <code>{review.oid.slice(0, 10)}</code>. Fetch to see the upstream tip.</p>
    {/if}
    {#if initialAction !== 'push'}
      <label>{initialAction === 'pull' ? 'Integration strategy' : 'Remote action'}<select bind:value={operation} disabled={busy}>
        {#if initialAction === 'pull'}<option value="" disabled>Choose an integration strategy</option>{/if}
        {#each available as op (op)}<option value={op}>{labels[op]}</option>{/each}
      </select></label>
    {/if}
    {#if pushBehind}<p>Integrate the incoming commits or fetch again to check whether the upstream has changed.</p>{/if}
    {#if operation === 'update'}<p>Fetch and move the local branch forward if its tip is an ancestor of the upstream tip.</p>{/if}
    {#if operation === 'pull-merge'}<p>Fetch and merge upstream commits into the local branch. Conflicts may require resolution in Local Changes.</p>{/if}
    {#if operation === 'pull-rebase'}<p>Fetch and replay local commits onto upstream. Replayed commits receive new IDs. Commit or stash tracked changes first.</p>{/if}
    {#if operation === 'push-lease'}<p>Replace the remote branch at <code>{review.upstreamOid.slice(0, 10)}</code> with <code>{review.oid.slice(0, 10)}</code>.</p>{/if}
    {#if reviewed && review.oid}
      <p class="review-target">{pushing ? 'Source' : initialAction !== 'pull' && operation === 'fetch' ? 'Local branch' : 'Receiving checkout'}
        <code>{reviewed.ref}</code> · <code>{review.oid.slice(0, 12)}</code><br />
        {pushing ? 'Destination' : 'Remote branch'} <code>{review.remote}</code> · <code>refs/heads/{review.branch}</code>
        {#if review.upstreamOid} · <code>{review.upstreamOid.slice(0, 12)}</code>{/if}
        {#if remoteEndpoint}<code class="endpoint" title={remoteEndpoint}>{remoteEndpoint}</code>{/if}
      </p>
    {/if}
    {#if reviewed && review.oid && review.upstreamOid}
      {#key [reviewed.checkout, reviewed.ref, review.oid, review.upstreamOid, pushing, operation === 'push-lease'].join('\0')}
        <RevisionReview checkout={reviewed.checkout} local={review.oid} other={review.upstreamOid}
          localLabel={reviewed.ref.replace(/^refs\/heads\//, '')} otherLabel={destination}
          preferredSide={pushing ? 'left' : 'right'} counts={review.counts} replaceOther={operation === 'push-lease'} />
      {/key}
    {/if}
  {:else if !error}
    {#if !checkoutStore.status?.currentRef}
      <p>Check out a local branch to continue.</p>
    {:else if initialAction === 'push' && review?.publish}
      <p>Publish this branch from Remotes to set up its upstream.</p>
    {:else if initialAction === 'push' && destination}
      <p>Check the configuration for <code>{destination}</code> in Remotes. Push requires a remote with a single push destination.</p>
    {:else if destination}
      <p>Review the remote configuration for <code>{destination}</code> in Remotes.</p>
    {:else}
      <p>Configure an upstream for this branch in Remotes.</p>
    {/if}
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    <Button onclick={onsettings} disabled={busy || loading}>Remotes</Button>
    <Button onclick={reviewAgain} disabled={busy || loading}>Review again</Button>
    {#if current && review?.current && review.fetch && (initialAction || error)}
      <Button onclick={() => run('fetch', true)} disabled={busy || loading}>Fetch &amp; review changes</Button>
    {/if}
    {#if onpull && current && review?.current && initialAction === 'push' && (pushBehind || error)}
      <Button onclick={onpull} disabled={busy || loading}>Review pull…</Button>
    {/if}
    <Button variant={operation === 'push-lease' ? 'danger' : 'primary'} onclick={() => { if (canRun && operation) void run(operation); }} disabled={!canRun}>
      {busy ? 'Working…' : initialAction ? title : 'Run action'}
    </Button>
  {/snippet}
</Modal>

<style>
  .review-target { min-width: 0; overflow-wrap: anywhere; }
  .endpoint { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
