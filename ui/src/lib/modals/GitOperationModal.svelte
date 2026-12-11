<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';

  let { open = $bindable(false), operation, target = '', title = operation }: { open?: boolean; operation: string; target?: string; title?: string } = $props();
  let reference = $state('');
  let message = $state('');
  let mainline = $state('');
  let resolved = $state<{ oid: string; message: string } | null>(null);
  let relationship = $state('');
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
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
    if (!open) return;
    reference = target || (['reword', 'undo'].includes(operation) ? checkoutStore.status?.head : ['rename', 'delete'].includes(operation) ? checkoutStore.status?.branch : checkoutStore.activeCommit?.id) || '';
    error = '';
    message = operation === 'rename' || operation === 'tag' ? '' : '';
    void resolve();
  });

  async function resolve() {
    if (!reference) return;
    loading = true; error = '';
    try {
      resolved = await client.runAction<{oid: string; message: string}>('resolve', { ref: reference });
      if (operation === 'reword') message = resolved.message;
      relationship = operation === 'merge' && checkoutStore.status?.head
        ? String((await client.compare({ mode: 'relationship', from: checkoutStore.status.head, to: resolved.oid })).relationship ?? '')
        : '';
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); resolved = null; }
    finally { loading = false; }
  }

  async function run() {
    if (!resolved || !checkoutStore.status?.head) return;
    busy = true; error = '';
    try {
      await client.runAction(operation, {
        ref: operation === 'reword' || operation === 'undo' ? checkoutStore.status.head : reference,
        oid: resolved.oid,
        head: checkoutStore.status.head,
        currentRef: checkoutStore.status.currentRef,
        tree: checkoutStore.status.tree,
        ...(mainline ? { mainline } : {})
      }, operation === 'reword' || operation === 'rename' || operation === 'tag' ? message : '');
      open = false;
      await checkoutStore.refresh();
      toasts.notify(`${title} completed.`, 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>

<Modal {title} subtitle={`${checkoutStore.status?.repo ?? ''} · ${checkoutStore.status?.branch ?? ''}`} bind:open busy={busy || loading} {error}>
  <p>{descriptions[operation] ?? 'Apply this Git operation to the selected revision.'}</p>
  {#if relationship}<p class="merge-outcome">{relationship === 'already-merged' ? 'The receiving branch already contains all commits from the incoming branch.' : relationship === 'fast-forward' ? 'The receiving branch can fast-forward to the incoming tip.' : relationship === 'diverged' ? 'Both sides have unique commits. Git will create a merge commit and conflicts may require resolution.' : 'These revisions have no common ancestor in the available history.'}</p>{/if}
  {#if needsReference}
    <label>Revision or branch<input bind:value={reference} onchange={() => void resolve()} /></label>
  {/if}
  {#if needsMessage}
    <label>{operation === 'reword' ? 'Commit message' : operation === 'rename' ? 'New branch name' : 'Tag name'}
      {#if operation === 'reword'}<textarea rows="6" bind:value={message}></textarea>{:else}<input bind:value={message} />{/if}
    </label>
  {/if}
  {#if operation === 'revert'}<label>Mainline parent for merge commits (optional)<input inputmode="numeric" bind:value={mainline} placeholder="Leave empty for non-merge commits" /></label>{/if}
  {#if resolved}<p class="muted">Reviewed revision <code>{resolved.oid.slice(0, 12)}</code>: {resolved.message || '(no commit message)'}</p>{/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    <Button variant={['delete', 'undo', 'revert'].includes(operation) ? 'danger' : 'primary'} onclick={run} disabled={busy || loading || !resolved || (needsMessage && !message.trim())}>{busy ? 'Working…' : title}</Button>
  {/snippet}
</Modal>
