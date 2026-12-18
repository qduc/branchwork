<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import { RefreshCw } from '@lucide/svelte';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { tracking } from '../stores/tracking.svelte';
  import { plural } from '../text';
  import RevisionReview from './RevisionReview.svelte';
  import { ApiError, BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { NetworkReview } from '../types/git';

  let { open = $bindable(false), initialAction, pushTarget, quick = false, onsettings, onpull }: {
    open?: boolean;
    initialAction?: 'pull' | 'push';
    pushTarget?: { ref: string; oid: string };
    quick?: boolean;
    onsettings: () => void;
    onpull?: () => void;
  } = $props();
  let reviewed = $state<{ checkout: string; ref: string; review: NetworkReview } | null>(null);
  let operation = $state<Operation | ''>('');
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let needsReview = $state(false);
  let recovery = $state<'fetch' | 'review' | null>(null);
  const recoveryId = $props.id();
  let strategy = $state<HTMLSelectElement>();
  const cancelId = recoveryId + '-cancel';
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
  const pushBehind = $derived(operation === 'push' && (review?.counts?.behind ?? 0) > 0);
  const target = $derived(initialAction === 'push' ? pushTarget : undefined);
  const sourceRef = $derived(target?.ref ?? checkoutStore.status?.currentRef);
  const checkoutHead = $derived(`${checkoutStore.status?.currentRef ?? ''}@${checkoutStore.status?.head ?? ''}`);
  const available = $derived((initialAction === 'pull' ? pullActions : initialAction === 'push' ? ['push'] as const : syncActions)
    .filter(op => review && (review.current || target) && review[op]));
  const current = $derived(!!reviewed && reviewed.checkout === checkoutStore.id && reviewed.ref === sourceRef
    && (target ? reviewed.review.head === checkoutHead && reviewed.review.oid === target.oid
      : !checkoutStore.status?.head || reviewed.review.oid === checkoutStore.status.head));
  const destination = $derived(review?.remote && review.branch ? `${review.remote}/${review.branch}` : '');
  const title = $derived(initialAction === 'pull' ? 'Pull' : initialAction === 'push' ? 'Push' : 'Synchronize repository');
  const diverged = $derived(!!review?.counts?.ahead && !!review.counts.behind);
  const mergeBlock = $derived.by(() => {
    if (operation === 'pull-merge' && review?.mergeBlock) return review.mergeBlock;
    if (!diverged) return '';
    if (operation === 'update') return 'These branches have diverged. Choose another strategy.';
    if (operation === 'pull-merge' && review?.mergeMode === '--ff-only') {
      return 'These branches have diverged. Git only allows fast-forward merges.';
    }
    return '';
  });
  const canRun = $derived(!mergeBlock && current && !busy && !loading && !recovery && !!operation && available.includes(operation) && !pushBehind);
  const pushing = $derived(initialAction === 'push' || operation === 'push' || operation === 'push-lease');
  const confirmation = $derived.by(() => {
    if (busy) return 'Working…';
    if (operation === 'push' && canRun && review?.counts && review.counts.ahead > 1) {
      return `Push all ${review.counts.ahead} commits`;
    }
    return initialAction ? title : operation ? labels[operation] : 'Run action';
  });
  const remoteEndpoint = $derived(pushing ? review?.pushUrl : review?.fetchUrl);
  const branch = $derived(target ? target.ref.slice('refs/heads/'.length) : checkoutStore.status?.branch);
  const modalTitle = $derived(!branch || !initialAction ? title : initialAction === 'push' ? `Push ${branch}` : `Pull into ${branch}`);
  const subtitle = $derived([checkoutStore.repositoryLabel, (review?.oid || target?.oid || checkoutStore.status?.head || '').slice(0, 7),
    pushing && current && !recovery && destination ? `${branch} → ${destination}` : ''].filter(Boolean).join(' · '));
  const stale = $derived(!!reviewed && !current);
  const showReview = $derived(!mergeBlock && !loading && !stale && !recovery && !!review?.oid && !!review.upstreamOid && available.length > 0);
  // Without a usable upstream the only way forward is the remote configuration.
  const needsRemotes = $derived(!loading && !error && !stale && !(review && available.length) && !!sourceRef);
  const remotesLabel = $derived(review?.publish ? 'Publish branch…' : destination ? 'Open Remotes…' : 'Set upstream…');
  const showModal = $derived(!quick || needsReview);

  $effect(() => {
    const checkout = checkoutStore.id;
    const ref = sourceRef;
    const action = initialAction;
    if (!open) return;
    untrack(() => void load(checkout, ref, action, true));
    return () => { reviewRequest++; };
  });

  async function load(checkout = checkoutStore.id, ref = sourceRef, action = initialAction, quickStart = false) {
    const request = ++reviewRequest;
    const isCurrent = () => open && request === reviewRequest && checkout === checkoutStore.id;
    // Keep an ordinary Push in view after recovery. A force push always requires a new choice.
    const retryPush = operation === 'push' && reviewed?.checkout === checkout && reviewed.ref === ref;
    reviewed = null;
    recovery = null;
    error = '';
    operation = '';
    needsReview = quick && !quickStart;
    loading = Boolean(checkout && ref);
    if (!checkout || !ref) {
      if (quick) needsReview = true;
      return;
    }
    let quickOperation: Operation | '' = '';
    try {
      const snapshot = await new BranchworkClient(checkout).networkReview(ref, true);
      if (!isCurrent()) return;
      if (target && (snapshot.kind !== 'local' || snapshot.oid !== target.oid)) {
        throw new Error('The selected branch changed. Close this review and select the branch again.');
      }
      const expectedHead = target ? checkoutHead : `${ref}@${snapshot.oid}`;
      if (ref !== sourceRef || snapshot.head !== expectedHead) {
        throw new Error('The checked-out branch changed. Review the remote action again.');
      }
      reviewed = { checkout, ref, review: snapshot };
      if (quickStart && quick && action === 'pull' && snapshot.update &&
          !(snapshot.counts?.ahead && snapshot.counts.behind)) {
        quickOperation = 'update';
      } else if (quickStart && quick && action === 'push' && !target && snapshot.current &&
          snapshot.push && snapshot.counts?.behind === 0) {
        quickOperation = 'push';
      }
      // A known divergence calls for an explicit choice of integration strategy.
      if (action !== 'pull' || !snapshot.counts?.ahead || !snapshot.counts.behind) {
        operation = retryPush && available.includes('push') ? 'push' : available[0] ?? '';
      }
    } catch (cause) {
      if (isCurrent()) {
        error = cause instanceof Error ? cause.message : String(cause);
        if (quick) needsReview = true;
      }
    } finally {
      if (isCurrent()) loading = false;
    }
    if (isCurrent()) {
      if (quickOperation) void run(quickOperation);
      else if (quick) needsReview = true;
    }
  }

  async function reviewAgain() {
    const request = ++reviewRequest;
    const checkout = checkoutStore.id;
    loading = true;
    await checkoutStore.refresh();
    if (request === reviewRequest && open && checkout === checkoutStore.id) {
      await load();
      await tick();
      if (open && checkout === checkoutStore.id && document.activeElement === document.body) restoreFocus();
    }
  }

  function restoreFocus() {
    (document.getElementById(recoveryId) ?? strategy ?? document.getElementById(cancelId))?.focus();
  }

  async function run(action: Operation, reviewAfterFetch = false) {
    if (!reviewed || !current || busy || loading || !reviewed.review[action]) return;
    const { ref, review } = reviewed;
    const checkout = checkoutStore.id;
    const previousFocus = document.activeElement;
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      const pulls = pullActions.includes(action);
      const request = new BranchworkClient(checkout).network<{
        ok?: boolean; paused?: boolean; message?: string; reviewedUpstreamChanged?: boolean;
      }>({
        op: action, ref, head: review.head, oid: review.oid, ticket: review.ticket, expectedUpstream: review.upstreamOid || (action === 'push' ? 'missing' : undefined),
        mergeMode: action === 'pull-merge' ? review.mergeMode : undefined,
        reviewedUpstream: pulls ? review.upstreamOid || 'missing' : undefined
      }, '');
      const result = await checkoutStore.trackNetworkProgress(checkout, request);
      if ((result.ok && (action === 'fetch' || pulls)) || result.reviewedUpstreamChanged) {
        window.dispatchEvent(new CustomEvent('branchwork:fetched', { detail: { checkout, ref } }));
      }
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (!open || checkout !== checkoutStore.id) return;
      if (reviewAfterFetch || result.reviewedUpstreamChanged) {
        if (quick) needsReview = true;
        await load();
        if (result.reviewedUpstreamChanged && open && checkout === checkoutStore.id && !error) {
          error = result.message || 'The upstream changed. Review the fetched commits before pulling again.';
        }
        return;
      }
      if (result.paused) toasts.notify(result.message || 'Operation paused for conflict review.', 'warning');
      else toasts.notify(result.message || `${labels[action]} completed.`, 'success');
      if (action === 'push') void tracking.load(checkout, ref, checkoutStore.status?.head);
      open = false;
    } catch (cause) {
      if (cause instanceof ApiError) {
        if (cause.status === 409) recovery = 'fetch';
        if (cause.status === 412) recovery = 'review';
      }
      error = cause instanceof Error ? cause.message : String(cause);
      if (quick) needsReview = true;
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
    } finally {
      busy = false;
      await tick();
      if (open && checkout === checkoutStore.id &&
          (document.activeElement === document.body || document.activeElement === previousFocus)) {
        restoreFocus();
      }
    }
  }
</script>

{#if showModal}
<Modal title={modalTitle} {subtitle} size={showReview ? 'xl' : 'md'} bind:open {busy} error={recovery ? '' : error}>
  {#if loading}
    <Verdict tone="busy">Reviewing branch tracking…</Verdict>
  {:else if stale}
    <Verdict tone="warn">The branch changed. Review again.</Verdict>
  {:else if review && available.length}
    {#if initialAction !== 'push' && !recovery}
      <label>{initialAction === 'pull' ? 'Integration strategy' : 'Remote action'}<select bind:this={strategy} bind:value={operation} disabled={busy}>
        {#if initialAction === 'pull'}<option value="" disabled>Choose an integration strategy</option>{/if}
        {#each available as op (op)}<option value={op}>{labels[op]}</option>{/each}
      </select></label>
    {/if}
    {#if recovery}
      {#if error}<Verdict tone="warn">{error}</Verdict>
      {:else}<Verdict tone="busy">Fetching the latest commits…</Verdict>{/if}
    {:else if pushBehind}
      <Verdict tone="warn">
        {destination} has {plural(review.counts?.behind ?? 0, 'new commit')}.
        {review.current ? 'Pull or fetch first.' : `Switch to ${branch} to integrate the changes first.`}
      </Verdict>
    {:else if operation === 'push-lease'}
      <Verdict tone="danger">Replace the remote branch at <code>{review.upstreamOid.slice(0, 10)}</code> with <code>{review.oid.slice(0, 10)}</code>.</Verdict>
    {:else if operation === 'push'}
      <Verdict tone="ok">Pushes {review.counts?.ahead ? `${plural(review.counts.ahead, 'commit')} ` : ''}to <code>{destination}</code></Verdict>
    {:else if mergeBlock}
      <Verdict tone="warn">{mergeBlock}</Verdict>
    {:else if operation && pullActions.includes(operation) && !review.upstreamOid}
      <Verdict tone="info">Fetches <code>{destination}</code> for review before integrating.</Verdict>
    {:else if operation && pullActions.includes(operation) && review.counts?.behind === 0}
      <Verdict tone="info">No incoming commits. Checks <code>{destination}</code> for updates.</Verdict>
    {:else if operation === 'pull-merge' && (diverged || review.mergeMode === '--no-ff')}
      <Verdict tone="ok">Creates a merge commit on {branch} with <code>{destination}</code></Verdict>
    {:else if operation === 'update' || (operation && pullActions.includes(operation) && review.counts?.ahead === 0)}
      <Verdict tone="ok">Fast-forwards to <code>{destination}</code></Verdict>
    {:else if operation === 'pull-merge'}
      <Verdict tone="ok">Merges <code>{destination}</code> into {branch}</Verdict>
    {:else if operation === 'pull-rebase'}
      <Verdict tone="warn">Replays local commits onto <code>{destination}</code>
        {#snippet detail()}They get new IDs. Commit or stash tracked changes first.{/snippet}
      </Verdict>
    {:else if operation === 'fetch'}
      <Verdict tone="ok">Fetches <code>{destination}</code></Verdict>
    {:else}
      <Verdict tone="warn">Both sides have new commits. Choose a strategy.</Verdict>
    {/if}
    {#if reviewed && review.oid}
      <p class="hint review-target">{pushing ? 'Source' : initialAction !== 'pull' && operation === 'fetch' ? 'Local branch' : 'Receiving checkout'}
        <code>{reviewed.ref}</code> · <code>{review.oid.slice(0, 12)}</code><br />
        {pushing ? recovery ? 'Reviewed destination' : 'Destination' : 'Remote branch'} <code>{review.remote}</code> · <code>refs/heads/{review.branch}</code>
        {#if review.upstreamOid} · <code>{review.upstreamOid.slice(0, 12)}</code>{:else}<br />Upstream tip unknown. Fetch to see it.{/if}
        {#if remoteEndpoint}<code class="endpoint" title={remoteEndpoint}>{remoteEndpoint}</code>{/if}
        {#if pushing && review.fetchUrl && remoteEndpoint && remoteEndpoint !== review.fetchUrl}
          Tracking comes from a different fetch URL.
          <code class="endpoint">{review.fetchUrl}</code>
        {/if}
      </p>
    {/if}
    {#if showReview && reviewed}
      {#key [reviewed.checkout, reviewed.ref, review.oid, review.upstreamOid, pushing, operation === 'push-lease'].join('\0')}
        <RevisionReview checkout={reviewed.checkout} local={review.oid} other={review.upstreamOid}
          localLabel={reviewed.ref.replace(/^refs\/heads\//, '')} otherLabel={destination}
          preferredSide={pushing ? 'left' : 'right'} counts={review.counts} replaceOther={operation === 'push-lease'} />
      {/key}
    {/if}
  {:else if !error}
    {#if !sourceRef}
      <Verdict tone="warn">Check out a local branch first.</Verdict>
    {:else if initialAction === 'push' && review?.publish}
      <Verdict tone="warn">{branch} isn't published yet</Verdict>
    {:else if initialAction === 'push' && destination}
      <Verdict tone="warn">Can't push to <code>{destination}</code>
        {#snippet detail()}Push needs a remote with a single push URL.{/snippet}
      </Verdict>
    {:else if destination}
      <Verdict tone="warn">Can't use <code>{destination}</code>
        {#snippet detail()}Check its configuration in Remotes.{/snippet}
      </Verdict>
    {:else}
      <Verdict tone="warn">No upstream branch</Verdict>
    {/if}
  {/if}
  {#snippet utility()}
    {#if !stale && !recovery}<IconButton label="Review again" onclick={reviewAgain} disabled={busy || loading}><RefreshCw size={14} /></IconButton>{/if}
    {#if !needsRemotes}<Button variant="ghost" onclick={onsettings} disabled={busy || loading}>Remotes</Button>{/if}
    {#if current && review?.fetch && (review.current || target) && recovery !== 'review' && (initialAction || pushBehind || error || recovery)}
      <Button id={recovery === 'fetch' ? recoveryId : undefined} variant={recovery === 'fetch' ? 'primary' : 'ghost'} onclick={() => run('fetch', true)} disabled={busy || loading}>Fetch &amp; review changes</Button>
    {/if}
  {/snippet}
  {#snippet footer()}
    <Button id={cancelId} onclick={() => open = false} disabled={busy}>Cancel</Button>
    {#if stale || recovery === 'review'}<Button id={recoveryId} variant="primary" onclick={reviewAgain} disabled={busy || loading}>Review again</Button>{/if}
    {#if needsRemotes}<Button variant="primary" onclick={onsettings} disabled={busy}>{remotesLabel}</Button>{/if}
    {#if onpull && current && review?.current && operation === 'push' && !recovery && (pushBehind || error)}
      <Button id={pushBehind ? recoveryId : undefined} variant={canRun ? 'secondary' : 'primary'} onclick={onpull} disabled={busy || loading}>Review pull…</Button>
    {/if}
    <Button variant={operation === 'push-lease' ? 'danger' : 'primary'} onclick={() => { if (canRun && operation) void run(operation); }} disabled={!canRun}>
      {confirmation}
    </Button>
  {/snippet}
</Modal>
{/if}

<style>
  .review-target { min-width: 0; overflow-wrap: anywhere; }
  .endpoint { display: block; overflow-wrap: anywhere; }
</style>
