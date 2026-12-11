<script lang="ts">
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { isNative, saveNativeFilePatch } from '../api/transport'; import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let selected = $state<string[]>([]); let area = $state('working'); let review = $state<{token:string; bytes:number}|null>(null); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { selected = checkoutStore.changedFiles.map(file => file.path); area = checkoutStore.status?.stagedCount && checkoutStore.status.stagedCount === checkoutStore.changedFiles.length ? 'staged' : 'working'; void prepare(); } });
  function changeArea() {
    selected = area === 'working'
      ? checkoutStore.changedFiles.map(file => file.path)
      : checkoutStore.changedFiles.filter(file => area === 'staged' ? file.staged : !file.staged).map(file => file.path);
    void prepare();
  }
  async function prepare() {
    loading = true; error = ''; review = null;
    try { review = await client.filePatch({ area, mode: 'review' }, selected.join('\0')) as {token:string; bytes:number}; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function save() {
    if (!review) return; busy = true; error = '';
    try {
      if (isNative()) { if (!(await saveNativeFilePatch(checkoutStore.id, area, selected, review.token))) return; }
      else {
        const response = await client.downloadBinary('file-patch', { area, mode: 'download', token: review.token }, selected.join('\0'));
        if (!response.ok) throw new Error((await response.text()) || response.statusText);
        const url = URL.createObjectURL(await response.blob()); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${area}-changes.patch`; anchor.click(); URL.revokeObjectURL(url);
      }
      open = false; toasts.notify(isNative() ? 'Saved patch.' : 'Downloaded patch.', 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); review = null; }
    finally { busy = false; }
  }
</script>
<Modal title="Export file patch" subtitle={checkoutStore.status?.repo} bind:open busy={busy || loading} {error}>
  <label>Changes to export<select bind:value={area} onchange={changeArea}><option value="staged">Staged</option><option value="unstaged">Unstaged</option><option value="working">Combined since last commit</option></select></label>
  <p>{area === 'staged' ? 'Changes staged for the next commit.' : area === 'unstaged' ? 'Changes from the staging area to the working tree.' : 'Changes from the last commit to the working tree, including untracked files.'}</p>
  <div class="workflow-list">{#each checkoutStore.changedFiles as file}<label><input type="checkbox" bind:group={selected} value={file.path} onchange={() => void prepare()} /><span>{file.path}<small>{file.untracked ? 'Untracked' : file.staged ? 'Staged' : 'Unstaged'}</small></span></label>{/each}</div>
  {#if review}<p role="status">{selected.length} {selected.length === 1 ? 'file' : 'files'} · {review.bytes.toLocaleString()} bytes</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={save} variant="primary" disabled={busy || loading || !review || !selected.length}>{isNative() ? 'Save patch…' : 'Download patch'}</Button>{/snippet}
</Modal>
