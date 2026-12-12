<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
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
    subtitle = `${status.repo} · ${status.branch}`;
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
    } finally { busy = false; }
  }
</script>

<Modal title="Discard local changes" {subtitle} size="lg" bind:open {onclose} {busy} {error}>
  <p>Discard selected unstaged tracked changes. Staged changes are restored to the working copy when present.</p>
  {#if !files.length && !error}<p>No tracked files with unstaged changes.</p>{/if}
  <div class="workflow-list">
    {#each files as file (file)}
      <label>
        <input type="checkbox" value={file} checked={selected.includes(file)} disabled={busy} onchange={(event) => toggle(file, event.currentTarget.checked)} />
        <span><code>{file}</code></span>
      </label>
    {/each}
  </div>
  {#if loading}<p>Reviewing selected files…</p>{/if}
  {#if review}
    <ul>
      {#each review.result.files as file (file.path)}
        <li><code>{file.path}</code> · {file.status} · {file.restoreFrom === 'staged' ? 'Restore staged version' : `Restore ${review.result.head || 'HEAD'}`}</li>
      {/each}
    </ul>
    <p class="muted">Git cannot undo this discard. Save a stash first if you need a recovery copy.</p>
  {/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>Cancel</Button>
    <Button onclick={discard} variant="danger" disabled={busy || loading || !review}>Discard selected changes</Button>
  {/snippet}
</Modal>
