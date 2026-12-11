<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient, type CheckoutRevision } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';

  let { checkout, onclose }: { checkout: string; onclose: () => void } = $props();
  let open = $state(true);
  let revision: CheckoutRevision | undefined;
  let review = $state<Awaited<ReturnType<BranchworkClient['previewAmend']>>>();
  let message = $state('');
  let subtitle = $state('');
  let includeStaged = $state(false);
  let loading = $state(true);
  let busy = $state(false);
  let error = $state('');
  const canSave = $derived(review && message.trim() && (includeStaged || message.trim() !== review.message.trim()));

  onMount(() => {
    void load();
  });

  async function load() {
    const { id, status } = checkoutStore;
    if (id !== checkout || !status?.tree || !status.head || status.currentRef === undefined) {
      error = 'The latest commit is unavailable. Refresh the checkout and try again.';
      loading = false;
      return;
    }
    revision = { tree: status.tree, currentRef: status.currentRef, head: status.head };
    subtitle = `${status.repo} · ${status.branch} · ${status.head.slice(0, 10)}`;
    try {
      const result = await new BranchworkClient(checkout).previewAmend(revision);
      message = result.message;
      review = result;
      includeStaged = result.count > 0;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally { loading = false; }
  }

  async function amend() {
    if (busy || !canSave || !revision) return;
    busy = true;
    error = '';
    try {
      await checkoutStore.commit(message, { checkout, revision, mode: includeStaged ? '1' : 'message' });
      onclose();
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>

<Modal title={review?.count ? 'Amend latest commit' : 'Edit latest commit message'} {subtitle} bind:open {onclose} {busy} {error}>
  {#if loading}<p role="status">Loading commit…</p>{/if}
  {#if review}
    <p>Branchwork saves the previous commit as a backup.</p>
    {#if review.count}
      <label class="checkbox"><input type="checkbox" bind:checked={includeStaged} disabled={busy} /> Include staged changes</label>
      <p class="muted">
        {review.count} staged {review.count === 1 ? 'file' : 'files'} {includeStaged ? 'will be included' : 'will stay staged'}.
        {#if review.count > review.paths.length} Showing the first {review.paths.length}.{/if}
      </p>
      <ul class="workflow-list" aria-label="Staged files">
        {#each review.paths as path (path)}<li><code>{path}</code></li>{/each}
      </ul>
    {/if}
    <label>Commit message<textarea bind:value={message} rows="5" disabled={busy}></textarea></label>
  {/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>Cancel</Button>
    <Button variant="primary" disabled={busy || loading || !canSave} onclick={amend}>{includeStaged ? 'Amend commit' : 'Save message'}</Button>
  {/snippet}
</Modal>
