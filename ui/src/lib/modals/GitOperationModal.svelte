<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import { RefreshCw } from '@lucide/svelte';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import RevisionReview from './RevisionReview.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { preferences } from '../stores/preferences.svelte';
  import { router } from '../stores/router.svelte';
  import { renameSidebarBranch } from '../views/checkout/branchSidebar.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { MergePolicy } from '../types/git';

  let { open = $bindable(false), operation, target = '', title = operation }: { open?: boolean; operation: string; target?: string; title?: string } = $props();
  let reference = $state('');
  let message = $state('');
  let nameInput = $state<HTMLInputElement>();
  let keepStaged = $state(false);
  let mainline = $state('');
  type Review = MergePolicy & {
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
  const recoveryId = $props.id();
  const cancelId = recoveryId + '-cancel';
  const pickMergeBranch = $derived(operation === 'merge' && !target);
  const mergeBranches = $derived(checkoutStore.action?.branches?.filter(branch => branch.ref !== checkoutStore.status?.currentRef) ?? []);
  const branchGroups = [
    { kind: 'local', label: 'Local branches' },
    { kind: 'remote', label: 'Remote-tracking branches' },
  ] as const;
  const mergeBranchName = $derived(reference.replace(/^refs\/(heads|remotes)\//, ''));
  const integrate = $derived(operation === 'merge' || operation === 'rebase');
  const singleCommit = $derived(operation === 'cherry-pick' || operation === 'revert');
  const blockedByEdits = $derived((integrate || singleCommit) && checkoutStore.status?.trackedChanges);
  const strategies = [
    { flag: '--ff', label: 'Fast-forward when possible' },
    { flag: '--ff-only', label: 'Fast-forward only' },
    { flag: '--no-ff', label: 'Always create a merge commit' }
  ];
  let strategy = $state('');
  let pause = $state(false);
  const effectiveMode = $derived(strategy || resolved?.mergeMode);
  const createsCommit = $derived(operation === 'merge' && effectiveMode !== '--ff-only' &&
    (relationship === 'diverged' || (relationship === 'fast-forward' && effectiveMode === '--no-ff')));
  const mergeBlock = $derived(operation === 'merge' && ready && (resolved?.mergeBlock ||
    (relationship === 'diverged' && effectiveMode === '--ff-only' ? (strategy ? 'These branches have diverged. Fast-forward only cannot merge them.' : 'Git requires a fast-forward. These branches have diverged.') : '')));
  const canApply = $derived(!mergeBlock && !blockedByEdits && relationship !== 'already-merged' && relationship !== 'no-common-ancestor');
  const stale = $derived(!!resolved && !ready);
  const receivingBranch = $derived(checkoutStore.status?.branch || 'current branch');
  const modalTitle = $derived(operation === 'merge' ? `Merge into ${receivingBranch}` : title);
  const subtitle = $derived(operation === 'merge'
    ? [checkoutStore.repositoryLabel, (resolved?.head || checkoutStore.status?.head || '').slice(0, 7)].filter(Boolean).join(' · ')
    : `${checkoutStore.repositoryLabel ?? ''} · ${checkoutStore.status?.branch ?? ''}`);
  const showReview = $derived((integrate || singleCommit) && ready && !!resolved?.head && !!resolved.oid && canApply);
  const mergeOutcome = $derived(createsCommit && pause ? 'Stages the merge for review before committing'
    : createsCommit && relationship === 'fast-forward'
    ? strategy ? 'Creates a merge commit' : 'Creates a merge commit as configured in Git'
    : relationship === 'fast-forward' ? `Fast-forwards ${receivingBranch}`
    : relationship === 'diverged' ? 'Creates a merge commit'
    : relationship === 'no-common-ancestor' ? `No shared history with ${receivingBranch}` : '');
  const offerLocalChanges = $derived(relationship !== 'already-merged' && (blockedByEdits
    || ((integrate || singleCommit) && !!error && !!(checkoutStore.status?.changedCount || checkoutStore.action?.operation))));
  const retryReview = $derived((integrate || singleCommit) && reference && (error || blockedByEdits || mergeBlock));
  const prioritizeReview = $derived(stale || (retryReview && !offerLocalChanges));
  const needsReference = $derived(!['reword', 'undo', 'rename', 'delete'].includes(operation));
  const needsMessage = $derived(['reword', 'rename', 'tag'].includes(operation));
  const refName = $derived((resolved?.ref ?? '').replace(/^refs\/(heads|tags|remotes)\//, ''));
  const canRun = $derived(!busy && !loading && ready && !!resolved?.head && canApply &&
    (!needsMessage || !!message.trim()) && (operation !== 'rename' || message !== refName));
  const short = $derived(resolved?.oid.slice(0, 7) ?? '');
  const displacedDraft = $derived(operation === 'rename' && ready && message && message !== refName &&
    preferences.drafts[preferences.draftKey(checkoutStore.id, 'refs/heads/' + message)]);
  // One line per operation, stated as the effect on this checkout (docs/dialog-design.md, copy budget).
  const outcome = $derived.by((): { tone: 'ok' | 'warn' | 'danger'; text: string; detail?: string } | null => {
    if (!resolved) return null;
    const branch = (resolved.currentRef || '').replace(/^refs\/heads\//, '') || 'Detached HEAD';
    const staged = resolved.stagedCount ? `Uses ${resolved.stagedCount} staged ${resolved.stagedCount === 1 ? 'file' : 'files'}.` : undefined;
    switch (operation) {
      case 'rebase': return { tone: 'warn', text: `Replays ${branch} onto ${refName === resolved.oid ? short : refName}`, detail: 'Replayed commits get new IDs.' };
      case 'cherry-pick': return { tone: 'ok', text: `Applies ${short} to ${branch}` };
      case 'revert': return { tone: 'warn', text: `Reverses ${short} on ${branch}`, detail: 'The original changes are shown below.' };
      case 'fixup': return { tone: 'ok', text: `Creates a fixup commit for ${short}`, detail: staged };
      case 'squash': return { tone: 'ok', text: `Creates a squash commit for ${short}`, detail: staged };
      case 'reword': return { tone: 'ok', text: `Replaces the message of ${short}` };
      case 'undo': return { tone: 'warn', text: `Moves ${branch} back to its parent`, detail: keepStaged ? 'Other edits stay unstaged.' : 'The changes return to your working copy unstaged.' };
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
      message = action === 'rename' ? reference.replace(/^refs\/heads\//, '') : '';
      if (action === 'rename') void tick().then(() => nameInput?.select());
      keepStaged = false;
      void resolve();
    });
    return () => { reviewRequest++; };
  });

  async function resolve() {
    if (busy) return;
    const request = ++reviewRequest;
    resolved = null;
    mainline = '';
    strategy = '';
    pause = false;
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
      if (integrate && !state.currentRef) throw new Error('Check out a local branch first.');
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
      const comparison: (MergePolicy & { relationship?: string }) | null = integrate && state.head
        ? await client.compare({ mode: 'relationship', from: state.head, to: revision.oid, mergeRef: operation === 'merge' ? state.currentRef : undefined })
        : null;
      if (!isCurrentReview()) return;
      if (operation === 'reword') message = revision.message;
      if (parents.parents.length > 1) mainline = '1';
      resolved = {
        checkout, ref, ...revision, head: state.head, currentRef: state.currentRef,
        tree: status?.tree, stagedCount: status?.stagedCount, ...parents,
        relationship: comparison?.relationship, mergeMode: comparison?.mergeMode, mergeBlock: comparison?.mergeBlock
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
    if (request === reviewRequest && open && checkout === checkoutStore.id) {
      await resolve();
      await restoreFocus(checkout);
    }
  }

  async function restoreFocus(checkout: string) {
    await tick();
    if (open && checkout === checkoutStore.id && document.activeElement === document.body) {
      (document.getElementById(recoveryId) ?? document.getElementById(cancelId))?.focus();
    }
  }

  async function run() {
    if (!canRun || !resolved) return;
    const { checkout, ref, oid, head, currentRef, tree } = resolved;
    const stopBeforeCommit = createsCommit && pause;
    const prepare = operation === 'undo' && keepStaged;
    const draftKey = preferences.draftKey(checkout, currentRef);
    const restoreMessage = prepare && !preferences.drafts[draftKey] ? resolved.message : '';
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      await new BranchworkClient(checkout).runAction(operation, {
        ref, oid, head, currentRef, tree, mainline, mergeMode: resolved.mergeMode,
        mergeStrategy: strategy || undefined, mergeCommit: stopBeforeCommit ? 'pause' : undefined,
        keepStaged: prepare ? '1' : undefined
      }, needsMessage ? message : '');
      if (restoreMessage && !preferences.drafts[draftKey]) preferences.setDraft(draftKey, restoreMessage);
      if (checkoutStore.id === checkout) open = false;
      if (operation === 'rename') {
        const oldName = ref.replace(/^refs\/heads\//, '');
        const nextRef = 'refs/heads/' + message;
        preferences.renameBranchDraft(checkout, ref, nextRef);
        renameSidebarBranch(checkout, ref, nextRef);
        await checkoutStore.refreshAfterRename(checkout, oldName, message);
        router.renameLogBranch(checkout, oldName, message);
      } else await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (checkoutStore.id !== checkout) return;
      if (stopBeforeCommit) {
        router.checkout(checkout, 'recovery');
        return;
      }
      if (prepare) {
        router.checkout(checkout, 'changes');
        await tick();
        if (checkoutStore.id !== checkout) return;
        window.dispatchEvent(new CustomEvent('branchwork:review-staged'));
      }
      toasts.notify(operation === 'undo' ? 'Commit undone.' : `${title} completed.`, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      // Git can leave an operation in progress, or the reviewed ref may have moved.
      if (integrate || singleCommit) resolved = null;
      await checkoutStore.refreshAfterOperation(checkout);
      if (open && checkoutStore.id === checkout) {
        if (integrate || singleCommit) {
          busy = false;
          await restoreFocus(checkout);
        } else nameInput?.focus();
      }
    } finally { busy = false; }
  }
  const quickInput = $derived(operation === 'rename' || operation === 'tag');
</script>

<!-- Naming a branch or tag is a single input, so it opens beside the object instead of over the checkout. -->
<Modal title={modalTitle} {subtitle} size={showReview ? 'xl' : quickInput ? 'sm' : 'md'} popover={quickInput} bind:open {busy} {error}>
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
  {#if operation === 'merge' && ready && resolved?.mergeMode && (relationship === 'fast-forward' || relationship === 'diverged')}
    <div class="merge-options">
      <label>Fast-forward policy
        <select disabled={busy} value={effectiveMode} onchange={event => {
          strategy = event.currentTarget.value === resolved?.mergeMode ? '' : event.currentTarget.value;
          pause = false;
        }}>
          {#each strategies as choice}
            <option value={choice.flag}>{choice.label}{choice.flag === resolved.mergeMode ? ' (Git default)' : ''}</option>
          {/each}
        </select>
      </label>
      <label class="checkbox"><input type="checkbox" bind:checked={pause} disabled={busy || !createsCommit} /> Stop before committing</label>
      {#if !createsCommit && relationship === 'fast-forward'}
        <span class="hint">A fast-forward skips the merge commit.</span>
      {/if}
    </div>
  {/if}
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if stale}<Verdict tone="warn">The checkout changed. Review again.</Verdict>
  {:else if relationship === 'already-merged'}<Verdict tone="info">{operation === 'rebase' ? 'Already up to date' : 'Already merged'}</Verdict>
  {:else if mergeBlock}<Verdict tone="warn">{mergeBlock}</Verdict>
  {:else if blockedByEdits && !error}
    <Verdict tone="warn">Commit or stash local changes first.
      {#snippet detail()}{#if mergeOutcome && (operation === 'merge' || relationship === 'fast-forward')}Then: {mergeOutcome.charAt(0).toLowerCase() + mergeOutcome.slice(1)}.{/if}{/snippet}
    </Verdict>
  {:else if mergeOutcome && (operation === 'merge' || relationship !== 'diverged')}<Verdict tone={relationship === 'no-common-ancestor' ? 'warn' : 'ok'}>{mergeOutcome}</Verdict>
  {:else if ready && outcome && operation !== 'merge'}
    <Verdict tone={outcome.tone} note={outcome.detail}>{outcome.text}</Verdict>
  {/if}
  {#if needsMessage}
    <label>{operation === 'reword' ? 'Commit message' : operation === 'rename' ? 'New branch name' : 'Tag name'}
      {#if operation === 'reword'}<textarea rows="6" bind:value={message}></textarea>{:else}
        <input bind:this={nameInput} bind:value={message} readonly={busy}
          onkeydown={(event) => { if (event.key === 'Enter' && !event.isComposing) void run(); }} />
      {/if}
    </label>
    {#if displacedDraft}
      <details><summary>An earlier draft for {message} will stay under the name {refName}.</summary><p>{displacedDraft}</p></details>
    {/if}
  {/if}
  {#if needsReference && operation !== 'merge'}
    <label>Revision or branch<input bind:value={reference} disabled={loading || busy} onchange={() => void resolve()} /></label>
  {/if}
  {#if resolved && resolved.parents.length > 1}
    <label>Mainline parent<select bind:value={mainline} disabled={busy}>
      {#each resolved.parents as parent, index}<option value={String(index + 1)}>Parent {index + 1} · {parent.slice(0, 12)} {resolved.subjects[parent] || ''}</option>{/each}
    </select></label>
  {/if}
  {#if ready && resolved && operation !== 'merge' && !['rename', 'delete'].includes(operation)}
    <p class="hint"><code>{resolved.oid.slice(0, 12)}</code> · {resolved.message || '(no commit message)'}</p>
  {/if}
  {#if operation === 'undo' && ready && resolved}
    <label class="checkbox">
      <input type="checkbox" bind:checked={keepStaged} disabled={busy} aria-describedby="undoDraft" />
      Keep changes staged and open Local Changes
    </label>
    <p id="undoDraft" class="hint">{preferences.drafts[preferences.draftKey(resolved.checkout, resolved.currentRef)]
      ? 'Your current draft will be kept.'
      : 'If selected, the commit message becomes your draft.'}</p>
  {/if}
  {#if showReview && resolved}
    {#key JSON.stringify([resolved.checkout, resolved.head, resolved.oid, resolved.currentRef, resolved.ref, mainline])}
      <RevisionReview checkout={resolved.checkout} local={resolved.head} other={resolved.oid}
        localLabel={resolved.currentRef.replace(/^refs\/heads\//, '')} otherLabel={mergeBranchName}
        preferredSide={operation === 'rebase' && relationship === 'diverged' ? 'left' : 'right'}
        filesOnly={singleCommit ? { kind: 'commit', parent: resolved.parents[Number(mainline || '1') - 1] } : undefined}
        localCommitsLabel={operation === 'rebase' ? 'Local commits' : 'Receiving branch commits'} />
    {/key}
  {/if}
  {#snippet utility()}
    {#if retryReview && !prioritizeReview}
      <IconButton label="Review again" onclick={reviewAgain} disabled={busy || loading}><RefreshCw size={14} /></IconButton>
    {/if}
  {/snippet}
  {#snippet footer()}
    <Button id={cancelId} onclick={() => open = false} disabled={busy}>Cancel</Button>
    {#if prioritizeReview}<Button id={recoveryId} variant="primary" onclick={reviewAgain} disabled={busy || loading}>Review again</Button>{/if}
    {#if offerLocalChanges}
      <Button id={prioritizeReview ? undefined : recoveryId} variant={prioritizeReview || canRun ? 'secondary' : 'primary'} onclick={() => { open = false; router.checkout(checkoutStore.id, 'changes'); }} disabled={busy}>Review Local Changes</Button>
    {/if}
    <Button variant={['delete', 'undo', 'revert'].includes(operation) ? 'danger' : 'primary'} onclick={run} disabled={!canRun}>{busy ? 'Working…' : createsCommit && pause ? 'Merge without committing' : title}</Button>
  {/snippet}
</Modal>

<style>
  .merge-options { display:flex; align-items:center; flex-wrap:wrap; gap:8px 16px }
  .merge-options label { display:flex; flex-direction:row; align-items:center; gap:6px; flex-wrap:wrap }
  .merge-options select { max-width:100% }
</style>
