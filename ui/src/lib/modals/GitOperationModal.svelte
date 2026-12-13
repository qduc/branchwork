<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import { RefreshCw } from '@lucide/svelte';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import RevisionReview from './RevisionReview.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { router } from '../stores/router.svelte';
  import { toasts } from '../stores/toast.svelte';

  let { open = $bindable(false), operation, target = '', title = operation }: { open?: boolean; operation: string; target?: string; title?: string } = $props();
  let reference = $state('');
  let message = $state('');
  let mainline = $state('');
  type Review = {
    checkout: string; ref: string; oid: string; message: string;
    head: string; currentRef: string; tree?: string; stagedCount?: number;
    parents: string[]; subjects: Record<string, string>; relationship?: string;
  };
  let resolved = $state<Review | null>(null);
  const ready = $derived(!!resolved && resolved.ref === reference && resolved.checkout === checkoutStore.id
    && (!checkoutStore.status?.head || resolved.head === checkoutStore.status.head)
    && (checkoutStore.status?.currentRef == null || resolved.currentRef === checkoutStore.status.currentRef));
  const relationship = $derived(ready ? resolved?.relationship : undefined);
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let reviewRequest = 0;
  const pickMergeBranch = $derived(operation === 'merge' && !target);
  const mergeBranches = $derived(checkoutStore.action?.branches?.filter(branch => branch.ref !== checkoutStore.status?.currentRef) ?? []);
  const branchGroups = [
    { kind: 'local', label: 'Local branches' },
    { kind: 'remote', label: 'Remote-tracking branches' },
  ] as const;
  const mergeBranchName = $derived(reference.replace(/^refs\/(heads|remotes)\//, ''));
  const blockedByEdits = $derived(operation === 'merge' && checkoutStore.status?.trackedChanges);
  const canMerge = $derived(!blockedByEdits && relationship !== 'already-merged' && relationship !== 'no-common-ancestor');
  const stale = $derived(!!resolved && !ready);
  const receivingBranch = $derived(checkoutStore.status?.branch || 'current branch');
  const modalTitle = $derived(operation === 'merge' ? `Merge into ${receivingBranch}` : title);
  const subtitle = $derived(operation === 'merge'
    ? [checkoutStore.status?.repo, (resolved?.head || checkoutStore.status?.head || '').slice(0, 7)].filter(Boolean).join(' · ')
    : `${checkoutStore.status?.repo ?? ''} · ${checkoutStore.status?.branch ?? ''}`);
  // The commit and diff browser only appears once the merge could actually run.
  const showMergeReview = $derived(operation === 'merge' && ready && !!resolved?.head && !!resolved.oid && canMerge);
  const mergeOutcome = $derived(relationship === 'fast-forward' ? `Fast-forwards ${receivingBranch}`
    : relationship === 'diverged' ? 'Creates a merge commit'
    : relationship === 'no-common-ancestor' ? `No shared history with ${receivingBranch}` : '');
  const offerLocalChanges = $derived(relationship !== 'already-merged' && (blockedByEdits
    || (operation === 'merge' && !!error && !!(checkoutStore.status?.changedCount || checkoutStore.action?.operation))));
  const needsReference = $derived(!['reword', 'undo'].includes(operation));
  const needsMessage = $derived(['reword', 'rename', 'tag'].includes(operation));
  const canRun = $derived(!busy && !loading && ready && !!resolved?.head && canMerge && (!needsMessage || !!message.trim()));
  const short = $derived(resolved?.oid.slice(0, 7) ?? '');
  const refName = $derived((resolved?.ref ?? '').replace(/^refs\/(heads|tags|remotes)\//, ''));
  // One line per operation, stated as the effect on this checkout (docs/dialog-design.md, copy budget).
  const outcome = $derived.by((): { tone: 'ok' | 'warn' | 'danger'; text: string; detail?: string } | null => {
    if (!resolved) return null;
    const branch = (resolved.currentRef || '').replace(/^refs\/heads\//, '') || 'Detached HEAD';
    const staged = resolved.stagedCount ? `Uses ${resolved.stagedCount} staged ${resolved.stagedCount === 1 ? 'file' : 'files'}.` : undefined;
    switch (operation) {
      case 'rebase': return { tone: 'warn', text: `Replays ${branch} onto ${short}`, detail: 'Replayed commits get new IDs.' };
      case 'cherry-pick': return { tone: 'ok', text: `Applies ${short} to ${branch}` };
      case 'revert': return { tone: 'ok', text: `Adds a commit that reverses ${short}` };
      case 'fixup': return { tone: 'ok', text: `Creates a fixup commit for ${short}`, detail: staged };
      case 'squash': return { tone: 'ok', text: `Creates a squash commit for ${short}`, detail: staged };
      case 'reword': return { tone: 'ok', text: `Replaces the message of ${short}` };
      case 'undo': return { tone: 'warn', text: `Moves ${branch} back to its parent`, detail: 'The changes stay in your working copy.' };
      case 'rename': return { tone: 'ok', text: `Renames ${refName}` };
      case 'delete': return { tone: 'danger', text: `Deletes ${refName}`, detail: 'Only if it is merged into HEAD.' };
      case 'tag': return { tone: 'ok', text: `Tags ${short}` };
      case 'checkout': return { tone: 'warn', text: `Detaches HEAD at ${short}` };
      default: return null;
    }
  });

  $effect(() => {
    const explicitTarget = target;
    const action = operation;
    if (open && checkoutStore.id) untrack(() => {
      reference = explicitTarget || (['reword', 'undo'].includes(action) ? checkoutStore.status?.head
        : ['rename', 'delete'].includes(action) ? checkoutStore.status?.currentRef
        : action === 'merge' ? '' : checkoutStore.activeCommit?.id) || '';
      error = '';
      message = '';
      void resolve();
    });
    return () => { reviewRequest++; };
  });

  async function resolve() {
    if (busy) return;
    const request = ++reviewRequest;
    resolved = null;
    mainline = '';
    error = '';
    loading = Boolean(reference);
    if (!reference) return;
    const checkout = checkoutStore.id;
    const ref = reference;
    const client = new BranchworkClient(checkout);
    const isCurrentReview = () => open && request === reviewRequest && checkout === checkoutStore.id && ref === reference;
    const usesIndex = operation === 'fixup' || operation === 'squash';
    try {
      const [state, revision, status] = await Promise.all([
        client.runAction<{ head: string; currentRef: string; operation: string }>('state', { scope: 'operation', recovery: 'availability' }),
        client.runAction<{ oid: string; message: string }>('resolve', { ref }),
        usesIndex ? client.getStatus() : null
      ]);
      if (!isCurrentReview()) return;
      if (state.operation) throw new Error(`Finish the active ${state.operation} operation first.`);
      if (operation === 'merge' && !state.currentRef) throw new Error('Check out a local branch before merging.');
      if (['reword', 'undo'].includes(operation) && revision.oid !== state.head) {
        throw new Error('This action requires the current HEAD commit.');
      }
      if (usesIndex && (!status?.stagedCount || !status.tree)) throw new Error('Stage changes before creating this commit.');
      if (status && (status.head !== state.head || status.currentRef !== state.currentRef)) {
        throw new Error('The checkout changed. Review this action again.');
      }
      const parents = ['cherry-pick', 'revert'].includes(operation)
        ? await client.getCommitParents(revision.oid, true)
        : { parents: [], subjects: {} };
      const relationship = operation === 'merge' && state.head
        ? String((await client.compare({ mode: 'relationship', from: state.head, to: revision.oid })).relationship ?? '')
        : undefined;
      if (!isCurrentReview()) return;
      if (operation === 'reword') message = revision.message;
      if (parents.parents.length > 1) mainline = '1';
      resolved = {
        checkout, ref, ...revision, head: state.head, currentRef: state.currentRef,
        tree: status?.tree, stagedCount: status?.stagedCount, relationship, ...parents
      };
    } catch (cause) {
      if (isCurrentReview()) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (request === reviewRequest) loading = false;
    }
  }

  async function reviewAgain() {
    const request = ++reviewRequest;
    const checkout = checkoutStore.id;
    loading = true;
    await checkoutStore.refresh();
    if (request === reviewRequest && open && checkout === checkoutStore.id) await resolve();
  }

  async function run() {
    if (!canRun || !resolved) return;
    const { checkout, ref, oid, head, currentRef, tree } = resolved;
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      await new BranchworkClient(checkout).runAction(operation, {
        ref, oid, head, currentRef, tree, mainline
      }, needsMessage ? message : '');
      if (checkoutStore.id === checkout) open = false;
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (checkoutStore.id !== checkout) return;
      toasts.notify(`${title} completed.`, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      await checkoutStore.refreshAfterOperation(checkout);
    } finally { busy = false; }
  }
  const quickInput = $derived(operation === 'rename' || operation === 'tag');
</script>

<!-- Naming a branch or tag is a single input, so it opens beside the object instead of over the checkout. -->
<Modal title={modalTitle} {subtitle} size={showMergeReview ? 'xl' : quickInput ? 'sm' : 'md'} popover={quickInput} bind:open {busy} {error}>
  {#if pickMergeBranch}
    <div class="field-group">
      <label>Incoming branch<select value={reference} disabled={busy || !mergeBranches.length}
        onchange={(event) => { reference = event.currentTarget.value; void resolve(); }}>
        <option value="">Choose a branch</option>
        {#each branchGroups as group (group.kind)}
          {@const branches = mergeBranches.filter(branch => branch.kind === group.kind)}
          {#if branches.length}
            <optgroup label={group.label}>
              {#each branches as branch (branch.ref)}<option value={branch.ref}>{branch.branch}</option>{/each}
            </optgroup>
          {/if}
        {/each}
      </select></label>
      {#if ready && resolved}<p class="hint"><code>{resolved.oid.slice(0, 7)}</code> · {resolved.message || '(no commit message)'}</p>{/if}
    </div>
    {#if !mergeBranches.length}<p>{checkoutStore.loading ? 'Loading branches…' : 'No other branches are available.'}</p>{/if}
  {:else if operation === 'merge'}
    <p class="hint">From <code>{mergeBranchName}</code>{#if ready && resolved} · <code>{resolved.oid.slice(0, 7)}</code> · {resolved.message || '(no commit message)'}{/if}</p>
  {/if}
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if stale}<Verdict tone="warn">The checkout changed. Review again.</Verdict>
  {:else if relationship === 'already-merged'}<Verdict tone="info">Already merged</Verdict>
  {:else if blockedByEdits && !error}
    <Verdict tone="warn">Commit or stash local changes first.
      {#snippet detail()}{#if mergeOutcome}Then: {mergeOutcome.charAt(0).toLowerCase() + mergeOutcome.slice(1)}.{/if}{/snippet}
    </Verdict>
  {:else if mergeOutcome}<Verdict tone={relationship === 'no-common-ancestor' ? 'warn' : 'ok'}>{mergeOutcome}</Verdict>
  {:else if ready && outcome && operation !== 'merge'}
    <Verdict tone={outcome.tone} note={outcome.detail}>{outcome.text}</Verdict>
  {/if}
  {#if needsReference && operation !== 'merge'}
    <label>Revision or branch<input bind:value={reference} disabled={loading || busy} onchange={() => void resolve()} /></label>
  {/if}
  {#if needsMessage}
    <label>{operation === 'reword' ? 'Commit message' : operation === 'rename' ? 'New branch name' : 'Tag name'}
      {#if operation === 'reword'}<textarea rows="6" bind:value={message}></textarea>{:else}<input bind:value={message} />{/if}
    </label>
  {/if}
  {#if resolved && resolved.parents.length > 1}
    <label>Mainline parent<select bind:value={mainline} disabled={busy}>
      {#each resolved.parents as parent, index}<option value={String(index + 1)}>Parent {index + 1} · {parent.slice(0, 12)} {resolved.subjects[parent] || ''}</option>{/each}
    </select></label>
  {/if}
  {#if ready && resolved && operation !== 'merge' && !['rename', 'delete'].includes(operation)}
    <p class="hint"><code>{resolved.oid.slice(0, 12)}</code> · {resolved.message || '(no commit message)'}</p>
  {/if}
  {#if showMergeReview && resolved}
    {#key JSON.stringify([resolved.checkout, resolved.head, resolved.oid, resolved.currentRef, resolved.ref])}
      <RevisionReview checkout={resolved.checkout} local={resolved.head} other={resolved.oid}
        localLabel={resolved.currentRef.replace(/^refs\/heads\//, '')} otherLabel={mergeBranchName} preferredSide="right"
        localCommitsLabel="Receiving branch commits" />
    {/key}
  {/if}
  {#snippet utility()}
    {#if !stale && operation === 'merge' && (error || blockedByEdits) && reference}
      <IconButton label="Review again" onclick={reviewAgain} disabled={busy || loading}><RefreshCw size={14} /></IconButton>
    {/if}
  {/snippet}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    {#if stale}<Button variant="primary" onclick={reviewAgain} disabled={busy || loading}>Review again</Button>{/if}
    {#if offerLocalChanges}
      <Button variant={stale || canRun ? 'secondary' : 'primary'} onclick={() => { open = false; router.checkout(checkoutStore.id, 'changes'); }} disabled={busy}>Review Local Changes</Button>
    {/if}
    <Button variant={['delete', 'undo', 'revert'].includes(operation) ? 'danger' : 'primary'} onclick={run} disabled={!canRun}>{busy ? 'Working…' : title}</Button>
  {/snippet}
</Modal>
