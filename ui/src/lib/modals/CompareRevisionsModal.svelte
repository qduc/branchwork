<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { ChangedFile } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let from = $state('HEAD');
  let to = $state('');
  let base = $state('tip');
  let resolvedBase = $state('');
  let files = $state<ChangedFile[]>([]);
  let patch = $state('');
  let loading = $state(false);
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { to = checkoutStore.activeCommit?.id || 'HEAD'; void review(); } });
  async function review() {
    if (!from.trim() || !to.trim()) return;
    loading = true; error = ''; patch = '';
    try { const result = await client.compare({ from, to, mode: 'files', base }); resolvedBase = String(result.base ?? from); files = (result.files as ChangedFile[]) ?? []; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); files = []; }
    finally { loading = false; }
  }
  async function show(file: ChangedFile) {
    loading = true; error = '';
    try { patch = await client.compareFile({ from: resolvedBase || from, to, file: file.path, oldPath: file.oldPath }); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
</script>
<Modal title="Compare revisions" subtitle={checkoutStore.status?.repo} size="xl" bind:open busy={loading} {error}>
  <div class="inline"><label>From revision<input bind:value={from} /></label><label>To revision<input bind:value={to} /></label></div>
  <label>Comparison base<select bind:value={base}><option value="tip">Compare tips</option><option value="merge-base">Compare merge base to “to”</option></select></label>
  <Button onclick={review} disabled={loading}>Load changed files</Button>
  <div class="workflow-list">{#each files as file}<button class="file" onclick={() => show(file)}>{file.status} · <code>{file.path}</code>{#if file.oldPath}<small>from {file.oldPath}</small>{/if}</button>{:else}<p class="empty-inline">{loading ? 'Loading…' : 'No changed files.'}</p>{/each}</div>
  {#if patch}<pre class="workflow-preview">{patch || 'No diff for this file.'}</pre>{/if}
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
