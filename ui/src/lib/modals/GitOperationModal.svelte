<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';

  let { open = $bindable(false), operation, target = '', title = operation }: { open?: boolean; operation: string; target?: string; title?: string } = $props();
  let reference = $state('');
  let message = $state('');
  let mainline = $state('');
  type Review = {
    checkout: string; ref: string; oid: string; message: string;
    head: string; currentRef: string; tree?: string; stagedCount?: number;
    parents: string[]; subjects: Record<string, string>;
  };
  let resolved = $state<Review | null>(null);
  const ready = $derived(!!resolved && resolved.ref === reference && resolved.checkout === checkoutStore.id);
  let relationship = $state('');
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  const needsReference = $derived(!['reword', 'undo'].includes(operation));
  const needsMessage = $derived(['reword', 'rename', 'tag'].includes(operation));
  const descriptions: Record<string, string> = {
    merge: 'Merge the selected revision into the current checkout.',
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
    if (open) untrack(() => {
      reference = target || (['reword', 'undo'].includes(operation) ? checkoutStore.status?.head : ['rename', 'delete'].includes(operation) ? checkoutStore.status?.currentRef : checkoutStore.activeCommit?.id) || '';
      error = '';
      message = '';
      void resolve();
    });
  });

  async function resolve() {
    if (busy || loading) return;
    resolved = null;
    relationship = '';
    mainline = '';
    if (!reference) return;
    loading = true;
    error = '';
    const checkout = checkoutStore.id;
    const ref = reference;
    const client = new BranchworkClient(checkout);
    const usesIndex = operation === 'fixup' || operation === 'squash';
    try {
      const [state, revision, status] = await Promise.all([
        client.runAction<{ head: string; currentRef: string; operation: string }>('state', { scope: 'operation', recovery: 'availability' }),
        client.runAction<{ oid: string; message: string }>('resolve', { ref }),
        usesIndex ? client.getStatus() : null
      ]);
      if (state.operation) throw new Error(`Finish the active ${state.operation} operation first.`);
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
      if (operation === 'merge' && state.head) {
        relationship = String((await client.compare({ mode: 'relationship', from: state.head, to: revision.oid })).relationship ?? '');
      }
      if (operation === 'reword') message = revision.message;
      if (parents.parents.length > 1) mainline = '1';
      resolved = {
        checkout, ref, ...revision, head: state.head, currentRef: state.currentRef,
        tree: status?.tree, stagedCount: status?.stagedCount, ...parents
      };
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }

  async function run() {
    if (!ready || !resolved || !resolved.head) return;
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

<Modal {title} subtitle={`${checkoutStore.status?.repo ?? ''} · ${checkoutStore.status?.branch ?? ''}`} bind:open busy={busy || loading} {error}>
  <p>{descriptions[operation] ?? 'Apply this Git operation to the selected revision.'}</p>
  {#if relationship}<p class="merge-outcome">{relationship === 'already-merged' ? 'The receiving branch already contains all commits from the incoming branch.' : relationship === 'fast-forward' ? 'The receiving branch can fast-forward to the incoming tip.' : relationship === 'diverged' ? 'Both sides have unique commits. Git will create a merge commit and conflicts may require resolution.' : 'These revisions have no common ancestor in the available history.'}</p>{/if}
  {#if needsReference}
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
    <p class="muted">Receiving checkout <code>{resolved.currentRef.replace(/^refs\/heads\//, '') || 'Detached HEAD'}</code> · <code>{resolved.head.slice(0, 12)}</code></p>
    {#if resolved.stagedCount}<p>Includes {resolved.stagedCount} staged {resolved.stagedCount === 1 ? 'file' : 'files'}.</p>{/if}
    <p class="muted">Reviewed revision <code>{resolved.oid.slice(0, 12)}</code>: {resolved.message || '(no commit message)'}</p>{/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    <Button variant={['delete', 'undo', 'revert'].includes(operation) ? 'danger' : 'primary'} onclick={run} disabled={busy || loading || !ready || !resolved?.head || relationship === 'already-merged' || (needsMessage && !message.trim())}>{busy ? 'Working…' : title}</Button>
  {/snippet}
</Modal>
