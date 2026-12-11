<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient, type DiscardHunkSnapshot } from '../api/client';
  import { toasts } from '../stores/toast.svelte';

  let { client, snapshot, subtitle, onclose, ondiscard }: {
    client: BranchworkClient;
    snapshot: DiscardHunkSnapshot;
    subtitle: string;
    onclose: () => void;
    ondiscard: () => Promise<void>;
  } = $props();

  let open = $state(true);
  let review = $state<Awaited<ReturnType<BranchworkClient['reviewDiscardHunk']>>>();
  let loading = $state(true);
  let busy = $state(false);
  let error = $state('');

  onMount(() => {
    void client.reviewDiscardHunk(snapshot).then(result => {
      review = result;
    }).catch(cause => {
      error = cause instanceof Error ? cause.message : String(cause);
    }).finally(() => {
      loading = false;
    });
  });

  async function discard() {
    if (!review || busy) return;
    busy = true;
    try {
      await client.discardHunk(snapshot, review.token);
      await ondiscard();
      onclose();
      toasts.notify('Hunk discarded.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      review = undefined;
    } finally { busy = false; }
  }
</script>

<Modal title="Discard hunk" {subtitle} bind:open {onclose} {busy} {error}>
  <p><code>{snapshot.file}</code></p>
  {#if loading}
    <p>Reviewing hunk…</p>
  {:else if review}
    <p><code>{review.header}</code></p>
    <p>{review.staged ? 'Restore this hunk from the staged version.' : `Restore this hunk from commit ${review.head}.`}</p>
    <p class="muted">Git cannot undo this discard.</p>
  {/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>Cancel</Button>
    <Button onclick={discard} variant="danger" disabled={busy || loading || !review}>Discard hunk</Button>
  {/snippet}
</Modal>
