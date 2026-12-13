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
  let subtitle = $state('');

  onMount(() => {
    const { status } = checkoutStore;
    if (status) subtitle = checkoutStore.operationLabel(status);
    void client.reviewDeleteUntracked(revision, paths).then(value => {
      review = value;
    }).catch(cause => {
      error = cause instanceof Error ? cause.message : String(cause);
    }).finally(() => {
      loading = false;
    });
  });

  async function remove() {
    if (!review || busy || client.checkout !== checkoutStore.id) return;
    const checkout = client.checkout ?? '';
    const files = paths;
    busy = true;
    try {
      await client.deleteUntracked(revision, files, review.token);
      onclose();
      await checkoutStore.refreshAfterDiscard(checkout, files);
      toasts.notify(`Deleted ${files.length} untracked ${files.length === 1 ? 'file' : 'files'}.`, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      review = undefined;
      await checkoutStore.refreshAfterDiscard(checkout, files);
    } finally { busy = false; }
  }
</script>

<Modal title="Delete untracked files" {subtitle} bind:open {onclose} {busy} {error}>
  <ul class="workflow-list confirm-list">
    {#each paths as path (path)}
      {@const file = review?.files.find(file => file.path === path)}
      <li><code>{path}</code>{#if file}<span class="row-tag">{file.symlink ? 'link' : `${file.bytes.toLocaleString()} bytes`}</span>{/if}</li>
    {/each}
  </ul>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else}<Verdict tone="danger">Git can't recover these files</Verdict>{/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>{error ? 'Back to changes' : 'Cancel'}</Button>
    <Button variant="danger" onclick={remove} disabled={busy || loading || !review}>Delete {plural(paths.length, 'file')}</Button>
  {/snippet}
</Modal>

<style>
  code { overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
