<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { BranchworkClient, type DiscardHunkSnapshot } from '../api/client';
  import { toasts } from '../stores/toast.svelte';

  let { client, snapshot, subtitle, onclose, onrefresh }: {
    client: BranchworkClient;
    snapshot: DiscardHunkSnapshot;
    subtitle: string;
    onclose: () => void;
    onrefresh: () => Promise<void>;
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
      await onrefresh();
      onclose();
      toasts.notify('Hunk discarded.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      review = undefined;
      await onrefresh();
    } finally { busy = false; }
  }
</script>

<Modal title="Discard hunk" {subtitle} bind:open {onclose} {busy} {error}>
  <p class="hint"><code>{snapshot.file}</code>{#if review} · <code>{review.header}</code>{/if}</p>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if review}
    <Verdict tone="danger">This can't be undone
      {#snippet detail()}Restores the hunk from {review?.staged ? 'the staged version' : `commit ${review?.head}`}.{/snippet}
    </Verdict>
  {/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>{error ? 'Back to changes' : 'Cancel'}</Button>
    <Button onclick={discard} variant="danger" disabled={busy || loading || !review}>Discard hunk</Button>
  {/snippet}
</Modal>
