<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { plural } from '../text';
  import { BranchworkClient, type CheckoutRevision } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';

  let { client, revision, paths, onclose }: {
    client: BranchworkClient;
    revision: CheckoutRevision;
    paths: string[];
    onclose: () => void;
  } = $props();
  let open = $state(true);
  let review = $state<Awaited<ReturnType<BranchworkClient['reviewDeleteUntracked']>>>();
  let busy = $state(false);
  let loading = $state(true);
  let error = $state('');

  onMount(() => {
    void client.reviewDeleteUntracked(revision, paths).then(value => {
      review = value;
    }).catch(cause => {
      error = cause instanceof Error ? cause.message : String(cause);
    }).finally(() => {
      loading = false;
    });
  });

  async function remove() {
    if (!review || busy) return;
    busy = true;
    try {
      await client.deleteUntracked(revision, paths, review.token);
      onclose();
      await checkoutStore.refreshAfterDiscard(client.checkout ?? '', paths);
      toasts.notify(`Deleted ${paths.length} untracked ${paths.length === 1 ? 'file' : 'files'}.`, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      review = undefined;
      await checkoutStore.refreshAfterDiscard(client.checkout ?? '', paths);
    } finally { busy = false; }
  }
</script>

<Modal title="Delete untracked files" bind:open {onclose} {busy} {error}>
  <ul class="workflow-list confirm-list">
    {#each paths as path (path)}
      {@const file = review?.files.find(file => file.path === path)}
      <li><code>{path}</code>{#if file}<span class="row-tag">{file.symlink ? 'link' : `${file.bytes.toLocaleString()} bytes`}</span>{/if}</li>
    {/each}
  </ul>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else}<Verdict tone="danger">Git can't recover these files</Verdict>{/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>Cancel</Button>
    <Button variant="danger" onclick={remove} disabled={busy || loading || !review}>Delete {plural(paths.length, 'file')}</Button>
  {/snippet}
</Modal>
