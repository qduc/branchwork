<script lang="ts">
  import { onMount, tick } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { StashEntry, StashReview } from '../types/git';
  let { open = $bindable(false), entry, action = 'apply', onapplied = () => {} }: { open?: boolean; entry?: StashEntry; action?: 'save' | 'apply' | 'pop' | 'drop'; onapplied?: () => void | Promise<void> } = $props();
  let review = $state<StashReview | null>(null);
  let message = $state('');
  let includeUntracked = $state(false);
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let client: BranchworkClient;
  const label = $derived(action === 'apply' ? 'Apply and keep stash' : action === 'pop' ? 'Apply and remove on success' : action === 'drop' ? 'Drop stash' : 'Save stash');
  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    void load();
  });
  async function load() {
    loading = true; error = ''; review = null;
    try { review = await client.reviewStash(action, entry?.id, entry?.slot, includeUntracked); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); review = null; }
    finally { loading = false; }
  }
  async function run() {
    if (!review || busy || loading || client.checkout !== checkoutStore.id) return;
    const finish = onapplied;
    const completed = `${label} completed.`;
    busy = true; error = '';
    try {
      await client.stashes({ op: action, id: entry?.id, slot: entry?.slot, token: review.token, ...(includeUntracked ? { includeUntracked: '1' } : {}) }, action === 'save' ? message : '');
      if (client.checkout === checkoutStore.id) {
        await checkoutStore.refresh();
        await finish();
      }
      open = false;
      toasts.notify(completed, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      review = null;
      if (client.checkout === checkoutStore.id) await checkoutStore.refresh();
    }
    finally {
      busy = false;
      if (error) {
        await tick();
        document.getElementById('refresh-stash-review')?.focus();
      }
    }
  }
  async function refreshList() {
    if (client.checkout !== checkoutStore.id || busy) return;
    busy = true;
    try {
      await onapplied();
      open = false;
    } finally { busy = false; }
  }
</script>
<!-- Saving a stash is reversible and needs only a message, so it opens beside its button; applying and dropping stay blocking reviews. -->
<Modal title={label} subtitle={[checkoutStore.repositoryLabel, review?.branch, entry?.slot, entry?.title].filter(Boolean).join(' · ')} size={action === 'save' ? 'sm' : 'md'} popover={action === 'save'} bind:open busy={busy || loading} {error}>
  <p>{action === 'drop' ? `Remove ${entry?.slot} from the stash list.` : action === 'pop' ? 'Apply the stash with its index, then remove it only after success.' : action === 'apply' ? 'Apply the stash with its index and keep it in the stash list.' : 'Save current staged and unstaged changes.'}</p>
  {#if action === 'save'}
    <label>Stash message<input bind:value={message} disabled={busy} /></label>
    <label class="checkbox">
      <input type="checkbox" checked={includeUntracked} disabled={loading || busy}
        onchange={(event) => { includeUntracked = event.currentTarget.checked; void load(); }} />
      Include untracked files
    </label>
    {#if !includeUntracked && checkoutStore.status?.untracked?.length}
      <p class="hint">Untracked files will stay in this checkout.</p>
    {/if}
  {/if}
  {#if review}<details open><summary>{review.files.length} changed {review.files.length === 1 ? 'file' : 'files'}</summary><ul>{#each review.files as file}<li><code>{file}</code></li>{/each}</ul></details>{/if}
  {#if loading}<p class="hint" role="status">Checking stash and working tree…</p>
  {:else if error && !review}
    <Button id="refresh-stash-review" onclick={action === 'save' ? load : refreshList} disabled={busy}>
      {action === 'save' ? 'Review again' : 'Refresh stash list'}
    </Button>
  {/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={run} variant={action === 'drop' ? 'danger' : 'primary'} disabled={busy || loading || !review || (action === 'save' && !review.files.length)}>{busy ? 'Working…' : label}</Button>{/snippet}
</Modal>
