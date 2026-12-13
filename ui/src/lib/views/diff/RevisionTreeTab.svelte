<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { FileCode2, Folder } from '@lucide/svelte';
  import type { ToolPosition } from '../../stores/toolTabs.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../../api/client';
  import type { LineInspectionTarget, TreePage } from '../../types/git';

  let { position, checkoutId, initialRef, oninspect, onrevision }: {
    position?: ToolPosition;
    checkoutId: string;
    initialRef: string;
    onrevision: (ref: string) => void;
    oninspect: (target: LineInspectionTarget) => void;
  } = $props();
  let ref = $state('');
  let path = $state('');
  let query = $state('');
  let appliedQuery = $state('');
  let tree = $state<HTMLDivElement>();
  let source = $state<HTMLElement>();
  let selectedPath = $state('');
  let listing = $state<TreePage | null>(null);
  let cursors = $state<(string | null)[]>([null]);
  let page = $state(0);
  let preview = $state<{ path: string; text: string } | null>(null);
  let start = $state(1);
  let end = $state(1);
  const tooManyLines = $derived(end - start >= 200);
  let loading = $state(false);
  let error = $state('');
  let request: AbortController | undefined;

  let revisionInView = '';
  let previewRequested = false;
  let previewScroll = 0;
  let selection: [number, number] | undefined;
  onMount(() => {
    ref = initialRef;
    const saved = position?.tree;
    if (!saved) return void openRevision();
    ({ path, query, appliedQuery, cursors, page, selectedPath, preview: previewRequested, scrollTop: previewScroll, selection } = saved);
    void load(saved.revision, page, true);
  });
  onDestroy(() => {
    request?.abort();
    if (position) position.tree = {
      revision: revisionInView, path, query, appliedQuery, cursors, page, selectedPath,
      preview: previewRequested, scrollTop: previewScroll, selection
    };
  });

  function beginRequest() {
    request?.abort();
    request = new AbortController();
    loading = true;
    error = '';
    return request.signal;
  }

  async function load(revision: string, pageIndex = 0, restoring = false) {
    const signal = beginRequest();
    preview = null;
    listing = null;
    revisionInView = revision;
    page = pageIndex;
    if (!restoring) {
      selectedPath = '';
      previewRequested = false;
      previewScroll = 0;
      selection = undefined;
    }
    try {
      const data = await new BranchworkClient(checkoutId).inspect<TreePage>(
        { op: 'tree', mode: 'page', ref: revision, path, q: appliedQuery, cursor: cursors[pageIndex] }, signal);
      if (signal.aborted) return;
      listing = data;
      revisionInView = data.revision;
      if (data.nextCursor) cursors[pageIndex + 1] = data.nextCursor;
      if (restoring && previewRequested) {
        const entry = data.entries.find(item => item.path === selectedPath && item.kind === 'blob');
        if (entry) await openEntry(data.revision, entry);
        else previewRequested = false;
      }
    } catch (cause) {
      if (!signal.aborted) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (!signal.aborted) loading = false;
    }
  }

  function openRevision() {
    if (ref.trim() !== initialRef) {
      onrevision(ref.trim());
      ref = initialRef;
      return;
    }
    path = query = appliedQuery = '';
    cursors = [null];
    return load(ref.trim());
  }

  async function changePage(revision: string, pageIndex: number, previousPath = '') {
    await load(revision, pageIndex);
    await tick();
    if (loading || document.activeElement !== document.body) return;
    const entries = tree?.querySelectorAll<HTMLButtonElement>('.file:not(:disabled)');
    const previous = Array.from(entries ?? []).find(button => button.dataset.path === previousPath);
    (previous ?? entries?.[0] ?? tree?.querySelector('input'))?.focus();
  }

  function browse(revision: string, directory: string) {
    const previousPath = path;
    path = directory;
    query = appliedQuery = '';
    cursors = [null];
    return changePage(revision, 0, previousPath);
  }

  function search(revision: string) {
    appliedQuery = query.trim();
    cursors = [null];
    return changePage(revision, 0);
  }

  function navigate(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const entries = Array.from(tree?.querySelectorAll<HTMLButtonElement>('.file:not(:disabled)') ?? []);
    const index = entries.indexOf(document.activeElement as HTMLButtonElement);
    const moves: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: entries.length - 1 };
    if (event.key === 'Escape' && preview) {
      void backToResults();
    } else if (preview || !listing) return;
    else if (event.key === 'Escape' && (query || appliedQuery)) {
      query = '';
      if (appliedQuery) void search(listing.revision);
    } else if (index >= 0 && event.key === 'ArrowLeft' && path) {
      void browse(listing.revision, path.split('/').slice(0, -1).join('/'));
    } else if (index >= 0 && event.key === 'ArrowRight') {
      entries[index].click();
    } else if (Object.hasOwn(moves, event.key) && (index >= 0 || (event.key === 'ArrowDown' && tree?.contains(event.target as Node)))) {
      entries[moves[event.key]]?.focus();
    } else return;
    event.preventDefault();
  }

  async function backToResults() {
    previewRequested = false;
    previewScroll = 0;
    selection = undefined;
    preview = null;
    await tick();
    tree?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  }

  function updateRange(field: HTMLTextAreaElement) {
    if (!preview || field !== source) return;
    // Textarea offsets are ordered even for a backwards selection. The end
    // is exclusive, so selecting through a newline still ends on that line.
    selection = [field.selectionStart, field.selectionEnd];
    const first = field.selectionStart;
    const last = Math.max(first, field.selectionEnd - 1);
    const text = preview.text;
    let from = 1;
    let to = 1;
    for (let i = text.indexOf('\n'); i >= 0 && i < last && i < text.length - 1; i = text.indexOf('\n', i + 1)) {
      if (i < first) from++;
      to++;
    }
    start = from;
    end = to;
  }

  function restorePreview(field: HTMLTextAreaElement, signal: AbortSignal) {
    field.setSelectionRange(selection?.[0] ?? 0, selection?.[1] ?? 0);
    updateRange(field);
    const top = previewScroll;
    field.scrollTop = top;
    if (!top || document.activeElement !== field) return;

    // WebKit can reveal the caret after focus, overriding the saved reading position.
    // Stop correcting as soon as the reader takes over.
    const restore = new AbortController();
    const cancel = () => restore.abort();
    for (const event of ['pointerdown', 'keydown', 'wheel', 'blur']) {
      field.addEventListener(event, cancel, { signal: restore.signal });
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!restore.signal.aborted && !signal.aborted && field === source) field.scrollTop = top;
      cancel();
    }));
  }

  async function openEntry(revision: string, entry: TreePage['entries'][number]) {
    if (entry.kind === 'tree') {
      await browse(revision, entry.path);
      return;
    }
    if (entry.kind !== 'blob') return;
    selectedPath = entry.path;
    previewRequested = true;
    const signal = beginRequest();
    try {
      const text = await new BranchworkClient(checkoutId).inspect<string>({ op: 'blob', ref: revision, path: entry.path }, signal);
      if (signal.aborted) return;
      start = end = 1;
      preview = { path: entry.path, text: text.replaceAll('\r\n', '\n') };
    } catch (cause) {
      if (!signal.aborted) {
        previewRequested = false;
        error = cause instanceof Error ? cause.message : String(cause);
      }
    } finally {
      if (!signal.aborted) {
        loading = false;
        await tick();
        if (!signal.aborted && (document.activeElement === document.body || (source && tree?.contains(document.activeElement)))) {
          (source ?? tree?.querySelector<HTMLButtonElement>('[aria-current="true"]'))?.focus({ preventScroll: previewScroll > 0 });
        }
        if (!signal.aborted && source instanceof HTMLTextAreaElement) restorePreview(source, signal);
      }
    }
  }
</script>

<Modal title="Repository at revision" subtitle={listing?.revision ?? ref} inline={true} size="fullscreen" {error}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (tree and file navigation) -->
  <div class="tree-panel" role="group" aria-label="Revision files" onkeydown={navigate}>
    <form class="tree-row" onsubmit={event => { event.preventDefault(); void openRevision(); }}>
      <label>Revision<input bind:value={ref} required /></label>
      <Button type="submit" size="sm" disabled={!ref.trim()}>Open revision</Button>
    </form>
    <div bind:this={tree} hidden={!!preview}>
      <form class="tree-row" onsubmit={event => { event.preventDefault(); if (listing) void search(listing.revision); }}>
        <SearchInput bind:value={query} label="Find files and folders" placeholder="Find files and folders" />
        <Button type="submit" size="sm" disabled={!listing}>Search</Button>
      </form>
      {#if loading}<p class="empty-inline" role="status">Loading repository contents…</p>{/if}
      {#if listing}
        {@const revision = listing.revision}
        {#if path || appliedQuery}
          <div class="tree-row">
            {#if path}<Button size="sm" onclick={() => browse(revision, path.split('/').slice(0, -1).join('/'))}>Up to parent folder</Button><code>{path}</code>{/if}
            {#if appliedQuery}<Button size="sm" onclick={() => { query = ''; void search(revision); }}>Clear search</Button>{/if}
          </div>
        {/if}
        <div class="workflow-list">
          {#each listing.entries as entry (entry.path)}
            <button type="button" class="file" data-path={entry.path} aria-current={entry.path === selectedPath} disabled={loading || entry.kind === 'commit'} onclick={() => openEntry(revision, entry)}>
              {#if entry.kind === 'tree'}<Folder size={15} />{:else}<FileCode2 size={15} />{/if}
              {entry.path}{entry.kind === 'tree' ? '/' : entry.kind === 'commit' ? ' (submodule)' : ''}
            </button>
          {:else}<p class="empty-inline">No entries.</p>{/each}
        </div>
        {#if page || listing.nextCursor}
          <div class="tree-row">
            <Button size="sm" onclick={() => changePage(revision, page - 1)} disabled={page === 0 || loading}>Previous page</Button>
            <span>Page {page + 1}</span>
            <Button size="sm" onclick={() => changePage(revision, page + 1)} disabled={!listing.nextCursor || loading}>Next page</Button>
          </div>
        {/if}
      {/if}
    </div>
    {#if preview && listing}
      {@const revision = listing.revision}
      <div class="tree-row">
        <Button size="sm" onclick={backToResults} title="Back to results (Escape)">Back to results</Button>
        {#if preview.text.length}
          <Button size="sm" disabled={tooManyLines} onclick={() => preview && oninspect({ ref: revision, path: preview.path, start, end })}>Inspect lines</Button>
          <span class="muted" aria-live="polite">{tooManyLines ? 'Choose up to 200 lines.' : start === end ? `Line ${start}` : `Lines ${start}–${end}`}</span>
        {/if}
      </div>
      <h3>{preview.path}</h3>
      {#if preview.text.length}
        <textarea class="workflow-preview" aria-label="File contents" readonly data-tree-preview bind:this={source}
          value={preview.text} onscroll={event => previewScroll = event.currentTarget.scrollTop}
          onselectionchange={event => updateRange(event.currentTarget)}></textarea>
      {:else}<p tabindex="-1" data-tree-preview bind:this={source}>This file is empty.</p>{/if}
    {/if}
  </div>
</Modal>
<style>
  :global(.modal-body):has(> .tree-panel) { grid-template: 1fr / minmax(0, 1fr); }
  .tree-panel { display: flex; flex-direction: column; min-height: 0; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
  .tree-row, .tree-row label, .file { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .tree-row { flex: none; margin: 0 0 8px; max-width: 780px; }
  .tree-row label, .tree-row :global(.search-input), .tree-row input { flex: 1; min-width: 0; }
  .tree-row input { font: 12px var(--font-mono); }
  .file { border-radius: 3px; }
  .file:hover:enabled, .file[aria-current=true] { background: var(--color-selection); }
  .file :global(svg) { flex: none; color: var(--color-muted); }
  .workflow-preview { flex: 1; min-height: 9rem; max-height: none; resize: none; margin-top: 8px; font-size: 13px; }
</style>
