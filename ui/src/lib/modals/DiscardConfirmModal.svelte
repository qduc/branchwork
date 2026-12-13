<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { plural } from '../text';
  import { BranchworkClient, type CheckoutRevision } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';

  type Review = { token: string; files: Array<{ path: string; restoreFrom: string; status: string }>; head?: string };
  let { checkout, onclose, paths }: { checkout: string; onclose: () => void; paths?: string[] } = $props();
  let open = $state(true);
  let client: BranchworkClient;
  let revision: CheckoutRevision;
  let subtitle = $state('');
  let files = $state<string[]>([]);
  let selected = $state<string[]>([]);
  let review = $state<{ result: Review; paths: string[] }>();
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let reviewRequest = 0;

  onMount(() => {
    const { id, status } = checkoutStore;
    if (id !== checkout || !status?.tree || status.head === undefined || status.currentRef === undefined) {
      error = 'The checkout is still loading.';
      return;
    }
    client = new BranchworkClient(id);
    revision = { tree: status.tree, head: status.head, currentRef: status.currentRef };
    subtitle = checkoutStore.operationLabel(status);
    const untracked = new Set(status.untracked);
    const available = (status.unstaged ?? []).filter(file => !untracked.has(file));
    files = paths ? available.filter(file => paths.includes(file)) : available;
    if (paths && paths.length !== files.length) {
      error = 'The selected files changed. Review the local changes again.';
      files = [];
      return;
    }
    selected = [...files];
    void prepare(selected);
  });

  function toggle(path: string, checked: boolean) {
    selected = checked ? files.filter(file => file === path || selected.includes(file)) : selected.filter(file => file !== path);
    void prepare(selected);
  }

  async function prepare(paths: string[]) {
    const request = ++reviewRequest;
    review = undefined;
    error = '';
    loading = paths.length > 0;
    if (!loading) return;
    try {
      const result = paths.length === 1
        ? await client.discardReview({ ...revision, file: paths[0] })
        : await client.discardReview({ ...revision, mode: 'review' }, paths.join('\0'));
      if (request === reviewRequest) review = { result, paths };
    } catch (cause) {
      if (request === reviewRequest) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (request === reviewRequest) loading = false;
    }
  }

  async function discard() {
    if (!review || busy || client.checkout !== checkoutStore.id) return;
    const { result: { token }, paths } = review;
    busy = true;
    error = '';
    try {
      if (paths.length === 1) await client.discardUnstagedFile({ ...revision, file: paths[0], token });
      else await client.discardUnstagedFiles({ ...revision, token }, paths.join('\0'));
      onclose();
      await checkoutStore.refreshAfterDiscard(client.checkout ?? '', paths);
      toasts.notify(`Discarded unstaged changes in ${paths.length} ${paths.length === 1 ? 'file' : 'files'}.`, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      review = undefined;
      await checkoutStore.refreshAfterDiscard(checkout, paths);
    } finally { busy = false; }
  }
</script>

<Modal title="Discard local changes" {subtitle} bind:open {onclose} {busy} {error}>
  {#if files.length}
    <div class="workflow-list confirm-list">
      {#each files as file (file)}
        {@const reviewed = review?.result.files.find(entry => entry.path === file)}
        <label>
          <input type="checkbox" value={file} checked={selected.includes(file)} disabled={busy || !!error} onchange={(event) => toggle(file, event.currentTarget.checked)} />
          <code>{file}</code>
          {#if reviewed?.restoreFrom === 'staged'}<span class="row-tag" title="Restores the staged version">keeps staged</span>{/if}
        </label>
      {/each}
    </div>
  {/if}
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if !files.length && !error}<Verdict tone="info">No tracked files with unstaged changes</Verdict>
  {:else if review}
    <Verdict tone="danger">This can't be undone
      {#snippet detail()}Stash first to keep a copy.{/snippet}
    </Verdict>
  {/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>{error ? 'Back to changes' : 'Cancel'}</Button>
    <Button onclick={discard} variant="danger" disabled={busy || loading || !review}>Discard {plural(selected.length, 'file')}</Button>
  {/snippet}
</Modal>

<style>
  code { overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
