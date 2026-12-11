<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { ChangedFile } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let from = $state('HEAD');
  let to = $state('');
  let base = $state('tip');
  let comparison = $state<{ from: string; to: string; files: ChangedFile[] } | null>(null);
  let patch = $state('');
  let loading = $state(false);
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  onMount(() => {
    to = checkoutStore.activeCommit?.id || 'HEAD';
    void review();
  });
  async function review() {
    if (loading || !from.trim() || !to.trim()) return;
    loading = true; error = ''; patch = ''; comparison = null;
    try {
      const result = await client.compare({ from: from.trim(), to: to.trim(), mode: 'files', base });
      comparison = { from: String(result.base), to: String(result.to), files: (result.files as ChangedFile[]) ?? [] };
    }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function show(file: ChangedFile) {
    if (loading || !comparison) return;
    loading = true; error = '';
    try { patch = await client.compareFile({ from: comparison.from, to: comparison.to, file: file.path, oldPath: file.oldPath }); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
</script>
<Modal title="Compare revisions" subtitle={checkoutStore.status?.repo} size="xl" bind:open busy={loading} {error}>
  <div class="inline"><label>From revision<input bind:value={from} /></label><label>To revision<input bind:value={to} /></label></div>
  <label>Comparison base<select bind:value={base}><option value="tip">Compare tips</option><option value="merge-base">Compare merge base to “to”</option></select></label>
  <Button onclick={review} disabled={loading}>Load changed files</Button>
  <div class="workflow-list">{#each comparison?.files ?? [] as file}<button class="file" disabled={loading} onclick={() => show(file)}>{file.status} · <code>{file.path}</code>{#if file.oldPath}<small>from {file.oldPath}</small>{/if}</button>{:else}<p class="empty-inline">{loading ? 'Loading…' : 'No changed files.'}</p>{/each}</div>
  {#if patch}<pre class="workflow-preview">{patch || 'No diff for this file.'}</pre>{/if}
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
