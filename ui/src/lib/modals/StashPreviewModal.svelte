<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import StashActionModal from './StashActionModal.svelte';
  import type { StashEntry } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let entries = $state<StashEntry[]>([]);
  let selected = $state<StashEntry | null>(null);
  let files = $state<Array<{path: string; status: string; source?: string}>>([]);
  let patch = $state('');
  let query = $state('');
  let loading = $state(false);
  let error = $state('');
  let actionOpen = $state(false);
  let action = $state<'save' | 'apply' | 'pop' | 'drop'>('apply');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load() {
    loading = true; error = '';
    try { entries = await client.stashes(); if (entries.length && !selected) await choose(entries[0]); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function choose(entry: StashEntry) {
    selected = entry; loading = true; error = ''; patch = '';
    try { files = (await client.stashFiles(entry.id)).files; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); files = []; }
    finally { loading = false; }
  }
  async function filePatch(file: {path: string; source?: string}) {
    if (!selected) return;
    loading = true; error = '';
    try { patch = await client.stashFilePatch(selected.id, file.path, file.source || 'tracked'); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  function act(value: typeof action) { action = value; actionOpen = true; }
</script>
<Modal title="Stash preview" subtitle={selected ? `${selected.slot} · ${selected.title}` : checkoutStore.status?.repo} size="xl" bind:open busy={loading} {error}>
  <SearchInput bind:value={query} label="Find stashes" />
  <div class="inline">{#each entries.filter(entry => `${entry.title} ${entry.slot} ${entry.id}`.toLowerCase().includes(query.toLowerCase())) as entry}<Button onclick={() => choose(entry)}>{entry.slot} · {entry.title}</Button>{/each}</div>
  {#if selected}<div class="workflow-list">{#each files as file}<button class="file" onclick={() => filePatch(file)}>{file.status} · <code>{file.path}</code>{#if file.source}<small>{file.source}</small>{/if}</button>{:else}<p class="empty-inline">No changes in this stash.</p>{/each}</div>{/if}
  {#if patch}<pre class="workflow-preview">{patch}</pre>{/if}
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button><Button onclick={() => act('save')} disabled={!checkoutStore.status?.changedCount}>Stash changes…</Button><Button onclick={() => act('drop')} variant="danger" disabled={!selected}>Drop…</Button><Button onclick={() => act('pop')} disabled={!selected}>Apply and remove…</Button><Button onclick={() => act('apply')} variant="primary" disabled={!selected}>Apply and keep…</Button>{/snippet}
</Modal>
{#if actionOpen && (selected || action === 'save')}<StashActionModal bind:open={actionOpen} entry={selected ?? undefined} {action} onapplied={load} />{/if}
