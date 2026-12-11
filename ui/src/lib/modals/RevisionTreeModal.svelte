<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import type { LineInspectionTarget, TreePage } from '../types/git';

  let { open = $bindable(false), checkoutId, initialRef, oninspect }: {
    open?: boolean;
    checkoutId: string;
    initialRef: string;
    oninspect: (target: LineInspectionTarget) => void;
  } = $props();
  let ref = $state('');
  let path = $state('');
  let query = $state('');
  let appliedQuery = '';
  let listing = $state<TreePage | null>(null);
  let cursors = $state<(string | null)[]>([null]);
  let page = $state(0);
  let preview = $state<{ path: string; text: string } | null>(null);
  let loading = $state(false);
  let error = $state('');
  let request: AbortController | undefined;

  onMount(() => { ref = initialRef; void openRevision(); });
  onDestroy(() => request?.abort());

  function beginRequest() {
    request?.abort();
    request = new AbortController();
    loading = true;
    error = '';
    return request.signal;
  }

  async function load(revision: string, pageIndex = 0) {
    const signal = beginRequest();
    preview = null;
    listing = null;
    try {
      const data = await new BranchworkClient(checkoutId).inspect<TreePage>(
        { op: 'tree', mode: 'page', ref: revision, path, q: appliedQuery, cursor: cursors[pageIndex] }, signal);
      if (signal.aborted) return;
      listing = data;
      page = pageIndex;
      if (data.nextCursor) cursors[pageIndex + 1] = data.nextCursor;
    } catch (cause) {
      if (!signal.aborted) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (!signal.aborted) loading = false;
    }
  }

  function openRevision() {
    path = query = appliedQuery = '';
    cursors = [null];
    return load(ref.trim());
  }

  function browse(revision: string, directory: string) {
    path = directory;
    query = appliedQuery = '';
    cursors = [null];
    return load(revision);
  }

  function search(revision: string) {
    appliedQuery = query.trim();
    cursors = [null];
    return load(revision);
  }

  async function openEntry(revision: string, entry: TreePage['entries'][number]) {
    if (entry.kind === 'tree') { await browse(revision, entry.path); return; }
    if (entry.kind !== 'blob') return;
    const signal = beginRequest();
    try {
      const text = await new BranchworkClient(checkoutId).inspect<string>({ op: 'blob', ref: revision, path: entry.path }, signal);
      if (!signal.aborted) preview = { path: entry.path, text };
    } catch (cause) {
      if (!signal.aborted) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (!signal.aborted) loading = false;
    }
  }
</script>

<Modal title="Repository at revision" subtitle={listing?.revision ?? ref} size="xl" bind:open {error}>
  <form class="inline" onsubmit={(event) => { event.preventDefault(); void openRevision(); }}>
    <label>Revision<input bind:value={ref} required /></label><Button type="submit" disabled={!ref.trim()}>Open revision</Button>
  </form>
  {#if loading}<p role="status">Loading repository contents…</p>{/if}
  {#if listing}
    {@const revision = listing.revision}
    {#if preview}
      <div class="inline">
        <Button onclick={() => preview = null}>Back to results</Button>
        {#if preview.text.length}
          <Button onclick={() => preview && oninspect({ ref: revision, path: preview.path, start: 1, end: 1 })}>Inspect lines</Button>
        {/if}
      </div>
      <h3>{preview.path}</h3>
      {#if preview.text.length}<pre class="workflow-preview">{preview.text}</pre>{:else}<p>This file is empty.</p>{/if}
    {:else}
      <div class="inline">{#if path}<Button onclick={() => browse(revision, path.split('/').slice(0, -1).join('/'))}>Up to parent folder</Button>{/if}<code>{path || '/'}</code></div>
      <form class="inline" onsubmit={(event) => { event.preventDefault(); void search(revision); }}>
        <SearchInput bind:value={query} label="Find files and folders" /><Button type="submit">Search</Button>
      </form>
      <div class="workflow-list">
        {#each listing.entries as entry (entry.path)}
          <button type="button" class="file" disabled={loading || entry.kind === 'commit'} onclick={() => openEntry(revision, entry)}>
            {entry.path}{entry.kind === 'tree' ? '/' : entry.kind === 'commit' ? ' (submodule)' : ''}
          </button>
        {:else}<p class="empty-inline">No entries.</p>{/each}
      </div>
      <div class="inline">
        <Button onclick={() => load(revision, page - 1)} disabled={page === 0 || loading}>Previous page</Button>
        <Button onclick={() => load(revision, page + 1)} disabled={!listing.nextCursor || loading}>Next page</Button>
      </div>
    {/if}
  {/if}
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
