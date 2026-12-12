<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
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
  const needsReference = $derived(!['reword', 'undo'].includes(operation));
  const needsMessage = $derived(['reword', 'rename', 'tag'].includes(operation));
  const canRun = $derived(!busy && !loading && ready && !!resolved?.head && canMerge && (!needsMessage || !!message.trim()));
  const descriptions: Record<string, string> = {
    rebase: 'Replay the current branch onto the selected revision. Replayed commits receive new IDs.',
    'cherry-pick': 'Apply the selected commit to the current checkout.',
    revert: 'Create a commit that reverses the selected revision.',
    fixup: 'Create an autosquash fixup commit from the staged changes.',
    squash: 'Create an autosquash commit and combine it later with the selected commit.',
    reword: 'Replace the current HEAD commit message.',
    undo: 'Reset HEAD to its parent with a mixed reset, preserving the checkout changes.',
    rename: 'Rename the selected local branch.',
    delete: 'Delete the selected local branch if it is merged into HEAD.',
    tag: 'Create a lightweight tag at the selected revision.',
    checkout: 'Detach HEAD at the selected revision.'
  };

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
</script>

<Modal {title} subtitle={`${checkoutStore.status?.repo ?? ''} · ${checkoutStore.status?.branch ?? ''}`} size={operation === 'merge' ? 'xl' : 'md'} bind:open {busy} {error}>
  {#if pickMergeBranch}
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
    {#if !mergeBranches.length}<p>{checkoutStore.loading ? 'Loading branches…' : 'No other branches are available.'}</p>{/if}
  {:else if operation === 'merge'}
    <p>Incoming branch <code>{mergeBranchName}</code></p>
  {:else}
    <p>{descriptions[operation] ?? 'Apply this Git operation to the selected revision.'}</p>
  {/if}
  {#if blockedByEdits && !error}
    <p role="status">Commit or stash your tracked changes before merging.</p>
  {/if}
  {#if loading}<p role="status">Reviewing revision…</p>
  {:else if resolved && !ready}<p role="status">The checkout changed. Review this action again.</p>{/if}
  {#if relationship}<p class="merge-outcome">{relationship === 'already-merged' ? 'The receiving branch already contains all commits from the incoming branch.' : relationship === 'fast-forward' ? 'The receiving branch can fast-forward to the incoming tip.' : relationship === 'diverged' ? 'Both sides have unique commits. Git will create a merge commit and conflicts may require resolution.' : 'These revisions have no common ancestor in the available history.'}</p>{/if}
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
  {#if ready && resolved}
    <p class="muted">Receiving checkout <code>{resolved.currentRef || 'Detached HEAD'}</code> · <code>{resolved.head.slice(0, 12)}</code></p>
    {#if resolved.stagedCount}<p>Includes {resolved.stagedCount} staged {resolved.stagedCount === 1 ? 'file' : 'files'}.</p>{/if}
    <p class="muted">{operation === 'merge' ? 'Incoming revision' : 'Reviewed revision'}
      {#if operation === 'merge' && resolved.ref !== resolved.oid}<code>{resolved.ref}</code> · {/if}
      <code>{resolved.oid.slice(0, 12)}</code> · {resolved.message || '(no commit message)'}</p>
    {#if operation === 'merge' && resolved.head && resolved.oid}
      {#key JSON.stringify([resolved.checkout, resolved.head, resolved.oid, resolved.currentRef, resolved.ref])}
        <RevisionReview checkout={resolved.checkout} local={resolved.head} other={resolved.oid}
          localLabel={resolved.currentRef.replace(/^refs\/heads\//, '')} otherLabel={mergeBranchName} preferredSide="right"
          localCommitsLabel="Receiving branch commits" />
      {/key}
    {/if}
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    {#if blockedByEdits || (operation === 'merge' && error && (checkoutStore.status?.changedCount || checkoutStore.action?.operation))}
      <Button onclick={() => { open = false; router.checkout(checkoutStore.id, 'changes'); }} disabled={busy}>Review Local Changes</Button>
    {/if}
    {#if (resolved && !ready) || (operation === 'merge' && (error || blockedByEdits) && reference)}
      <Button onclick={reviewAgain} disabled={busy || loading}>Review again</Button>
    {/if}
    <Button variant={['delete', 'undo', 'revert'].includes(operation) ? 'danger' : 'primary'} onclick={run} disabled={!canRun}>{busy ? 'Working…' : title}</Button>
  {/snippet}
</Modal>
