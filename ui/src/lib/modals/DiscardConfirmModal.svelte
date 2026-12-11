<script lang="ts">
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte';
  type Review = {token:string; files:Array<{path:string; restoreFrom:string; status:string}>; head?:string};
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let selected = $state<string[]>([]); let review = $state<Review | null>(null); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { selected = checkoutStore.changedFiles.filter(file => !file.staged && !file.untracked).map(file => file.path); void prepare(); } });
  async function prepare() {
    const status = checkoutStore.status; if (!status) return; loading = true; error = ''; review = null;
    try {
      review = selected.length === 1
        ? await client.discardReview({ file: selected[0], tree: status.tree, head: status.head, currentRef: status.currentRef })
        : await client.discardReview({ mode: 'review', tree: status.tree, head: status.head, currentRef: status.currentRef }, selected.join('\0'));
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function discard() {
    if (!review || !checkoutStore.status) return; busy = true; error = '';
    try {
      const status = checkoutStore.status;
      if (selected.length === 1) await client.discardUnstagedFile({file:selected[0],tree:status.tree,head:status.head,currentRef:status.currentRef,token:review.token});
      else await client.discardUnstagedFiles({tree:status.tree,head:status.head,currentRef:status.currentRef,token:review.token}, selected.join('\0'));
      open = false; await checkoutStore.refresh(); toasts.notify(`Discarded unstaged changes in ${selected.length} ${selected.length === 1 ? 'file' : 'files'}.`, 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); review = null; }
    finally { busy = false; }
  }
</script>
<Modal title="Discard local changes" subtitle={`${checkoutStore.status?.repo ?? ''} · ${checkoutStore.status?.branch ?? ''}`} size="lg" bind:open busy={busy || loading} {error}>
  <p>Discard selected unstaged tracked changes. Staged changes are restored to the working copy when present; otherwise files are restored from the last commit.</p>
  <div class="workflow-list">{#each checkoutStore.changedFiles.filter(file => !file.staged && !file.untracked) as file}<label><input type="checkbox" bind:group={selected} value={file.path} onchange={() => void prepare()} /><span><code>{file.path}</code></span></label>{/each}</div>
  {#if review}<ul>{#each review.files as file}<li><code>{file.path}</code> · {file.status} · {file.restoreFrom === 'staged' ? 'Restore staged version' : `Restore ${review.head?.slice(0,10) || 'HEAD'}`}</li>{/each}</ul><p class="muted">This cannot be undone by Git. Save a stash first if you need a recovery copy.</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={discard} variant="danger" disabled={busy || loading || !review || !selected.length}>Discard selected changes</Button>{/snippet}
</Modal>
