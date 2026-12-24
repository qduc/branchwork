<script lang="ts">
  import type { ToolPosition } from '../../stores/toolTabs.svelte';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { RefreshCw } from '@lucide/svelte';
  import { stashRowKey } from '../../git/stashRows';
  import { copyText } from '../../clipboard';
  import { navigateResults } from '../../modals/resultNavigation';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import StashActionModal from '../../modals/StashActionModal.svelte';
  import type { StashEntry } from '../../types/git';
  import DiffViewer from './DiffViewer.svelte';
  type StashFile = Awaited<ReturnType<BranchworkClient['stashFiles']>>['files'][number];
  let { initial, position }: { initial?: string; position?: ToolPosition } = $props();
  const session = untrack(() => position);
  const saved = session?.stash;
  let location: NonNullable<ToolPosition['stash']> = saved ?? { query: '', id: untrack(() => initial) };
  let entries = $state<StashEntry[]>([]);
  let selected = $state<StashEntry | null>(null);
  let files = $state<StashFile[]>([]);
  let patch = $state('');
  let patchError = $state('');
  let query = $state(saved?.query ?? '');
  const rowKey = $derived(stashRowKey(entries));
  let loading = $state(false);
  let error = $state('');
  let actionOpen = $state(false);
  let action = $state<'save' | 'apply' | 'pop' | 'drop'>('apply');
  let actionEntry = $state<StashEntry>();
  let list = $state<HTMLDivElement>();
  let fileList = $state<HTMLDivElement>();
  let previewed = $state(false);
  let patchFile = $state<StashFile>();
  let viewer = $state<ReturnType<typeof DiffViewer>>();
  let missing = $state(false);
  const client = new BranchworkClient(checkoutStore.id);
  const search = $derived(query.trim().toLowerCase());
  const visible = $derived(entries.filter(entry => `${entry.title} ${entry.slot} ${entry.id}`.toLowerCase().includes(search)));
  const active = $derived(selected && visible.includes(selected) ? selected : null);
  const disabled = $derived(loading || !active || !previewed);

  function navigate(event: KeyboardEvent) {
    if (event.isComposing || loading) return;
    if (event.key === 'Enter' && event.currentTarget instanceof HTMLInputElement) {
      event.preventDefault();
      const entry = visible.find(row => row.slot === search || row.id === search) ?? (visible.length === 1 ? visible[0] : null);
      if (entry) void choose(entry);
      else list?.querySelector<HTMLButtonElement>('[data-result]')?.focus();
    } else navigateResults(event, list, 'find-stashes');
  }
  let disposed = false;
  onMount(() => {
    void load(true);
  });
  onDestroy(() => {
    disposed = true;
    if (session) session.stash = { ...location, query };
  });

  async function load(first = false) {
    loading = true; error = ''; missing = false;
    const previous = location;
    const id = previous.id;
    selected = null; files = []; patch = ''; patchFile = undefined; previewed = false;
    try {
      const result = await client.stashes();
      if (disposed) return;
      entries = result;
      // Never substitute a different stash for an entry that moved or disappeared.
      const entry = id
        ? entries.find(row => row.id === id && row.slot === previous.slot) ?? entries.find(row => row.id === id)
        : first && !saved ? entries[0] : undefined;
      if (entry) {
        await preview(entry, previous);
        if (disposed) return;
        const file = files.find(item => item.path === previous.path && item.source === previous.source);
        if (file) await readPatch(file);
      } else missing = !!id && (first || !actionOpen);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      entries = [];
    } finally { loading = false; }
  }
  async function preview(entry: StashEntry, restore?: ToolPosition['stash']) {
    location = { query, id: entry.id, slot: entry.slot, path: restore?.path, source: restore?.source };
    selected = entry; missing = false; previewed = false;
    files = []; patch = ''; patchFile = undefined;
    try {
      files = (await client.stashFiles(entry.id)).files;
      previewed = true;
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
  }
  async function choose(entry: StashEntry) {
    if (loading || actionOpen) return;
    loading = true; error = '';
    await preview(entry);
    loading = false;
  }
  async function filePatch(file: StashFile) {
    if (!active || loading || actionOpen) return;
    loading = true;
    await readPatch(file);
    loading = false;
  }
  async function readPatch(file: StashFile) {
    if (!active) return;
    location = { ...location, path: file.path, source: file.source };
    patchError = ''; patch = '';
    patchFile = file;
    try { patch = await client.stashFilePatch(active.id, file.path, file.source || 'tracked'); }
    catch (cause) { patchError = cause instanceof Error ? cause.message : String(cause); }
  }
  export function handleShortcuts(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey || !fileList || actionOpen) return;
    viewer?.handleShortcuts(event);
    if (event.defaultPrevented || event.key !== 'F8' || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (loading) return;
    const rows = fileList.querySelectorAll<HTMLButtonElement>('.stash-file');
    const index = patchFile ? files.indexOf(patchFile) + (event.shiftKey ? -1 : 1) : 0;
    rows[index]?.focus();
    rows[index]?.click();
  }
  async function applied() {
    if (disposed) return;
    await load();
    if (disposed) return;
    actionOpen = false;
    await tick();
    if (!disposed && !active) document.getElementById('find-stashes')?.focus();
  }
  function act(value: typeof action, entry = active) {
    if (loading || actionOpen || client.checkout !== checkoutStore.id || (value !== 'save' && !entry)) return;
    action = value;
    actionEntry = value === 'save' ? undefined : entry ?? undefined;
    actionOpen = true;
  }

  function stashActions(entry: StashEntry): MenuItem[] {
    const reason = loading || actionOpen ? 'Wait for the current stash action to finish.' : undefined;
    const disabled = !!reason;
    return [
      { label: 'Preview stash', action: () => void choose(entry), disabled, reason },
      { label: 'Copy stash object ID', action: () => copyText(entry.id, 'Stash ID') },
      { divider: true, label: '' },
      { label: 'Apply and keep…', action: () => act('apply', entry), disabled, reason },
      { label: 'Apply and remove…', action: () => act('pop', entry), disabled, reason },
      { label: 'Drop stash…', action: () => act('drop', entry), disabled, reason, danger: true },
    ];
  }
</script>
<Modal id="stash-preview" title="Stash preview" subtitle={active ? `${active.slot} · ${active.title}` : checkoutStore.repositoryLabel} inline={true} size="fullscreen" busy={loading} {error}>
  <div class="stash-search">
    <SearchInput id="find-stashes" bind:value={query} label="Find stashes" onclear={() => query = ''} placeholder="Filter by message, slot, or commit" onkeydown={navigate} />
    <IconButton label="Refresh stashes" disabled={loading} onclick={() => load()}><RefreshCw size={14} /></IconButton>
  </div>
  {#if missing}<p class="hint" role="status">That stash is no longer available.</p>{/if}
  <div class="workflow-list stashes" bind:this={list}>
    {#each visible as entry (rowKey(entry))}
      <ActionContextMenu items={stashActions(entry)} label={`Actions for ${entry.slot} · ${entry.title}`}>
        <button type="button" data-result class="stash-row" aria-keyshortcuts="Shift+F10" aria-disabled={loading || actionOpen} aria-pressed={active === entry}
          onkeydown={navigate} onclick={() => choose(entry)}>
          <code>{entry.slot} ·</code><span>{entry.title}</span><small aria-hidden="true">{entry.id.slice(0, 8)}</small>
        </button>
      </ActionContextMenu>
    {:else}
      {#if loading}<p class="empty-inline">Loading stashes…</p>
      {:else if !error}<p class="empty-inline">{entries.length ? 'No matching stashes.' : 'No saved stashes.'}</p>{/if}
    {/each}
  </div>
  {#if active}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions (review shortcuts apply to the list and diff) -->
    <section class="stash-review" aria-label="Stash changes" onkeydown={handleShortcuts}>
      <div class="workflow-list files" bind:this={fileList}>
        {#each files as file}
          <button class="stash-file" aria-disabled={loading} aria-pressed={patchFile === file} title={file.path} onclick={() => filePatch(file)}>
            <span>{file.status}</span><code><bdi>{file.path}</bdi></code>{#if file.source}<small>{file.source}</small>{/if}
          </button>
        {:else}
          {#if loading}<p class="empty-inline" role="status">Loading stash files…</p>
          {:else if previewed}<p class="empty-inline">No changes in this stash.</p>{/if}
        {/each}
      </div>
      {#if patchFile}
        {@const source = patchFile.source}
        <DiffViewer bind:this={viewer} readonly {patch} {loading} error={patchError} checkout={client.checkout} file={patchFile.path}
          beforeLabel={source === 'untracked' ? 'Empty file' : source === 'unstaged' ? 'Stashed index' : 'Base commit'}
          afterLabel={source === 'untracked' ? 'Untracked in stash' : source === 'staged' ? 'Stashed index' : 'Stashed working tree'}
          readingKey={JSON.stringify([client.checkout, 'stash', active.id, source, patchFile.path])} />
      {:else if files.length}
        <p class="empty-inline">Select a file to preview its changes.</p>
      {/if}
    </section>
  {:else if visible.length && !loading}<p class="hint">Select a stash to review its changes.</p>{/if}
  {#snippet utility()}
    <Button variant="ghost" onclick={() => act('save')} disabled={loading || !checkoutStore.status?.changedCount}>Stash changes…</Button>
    <Button variant="ghost" onclick={() => act('drop')} {disabled}>Drop…</Button>
  {/snippet}
  {#snippet footer()}
    <Button onclick={() => act('pop')} {disabled}>Apply and remove…</Button>
    <Button onclick={() => act('apply')} variant="primary" {disabled}>Apply and keep…</Button>
  {/snippet}
</Modal>
{#if actionOpen && (actionEntry || action === 'save')}<StashActionModal bind:open={actionOpen} entry={actionEntry} {action} onapplied={applied} />{/if}

<style>
  :global(#stash-preview > .modal-body) { display: flex; flex-direction: column; gap: 10px; }
  .stash-search { display: flex; flex: none; gap: 8px; }
  .stash-search :global(.search-input) { flex: 1; }
  .workflow-list { grid-template-columns: minmax(0, 1fr); grid-auto-rows: max-content; }
  .workflow-list.stashes { min-height: 3em; max-height: 22vh; }
  .stash-review { display: grid; grid-template-columns: minmax(240px, 30%) minmax(0, 1fr); flex: 1; min-height: 240px; border: 1px solid var(--color-line); }
  .workflow-list.files { max-height: none; border-right: 1px solid var(--color-line); }
  @media (max-width: 700px) {
    .workflow-list.stashes { flex: none; }
    .stash-review { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, auto) minmax(240px, 1fr); min-height: 335px; }
    .workflow-list.files { max-height: 95px; border-right: 0; border-bottom: 1px solid var(--color-line); }
  }
  .stash-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: baseline; gap: 10px; padding: 7px 10px; text-align: left; border-radius: 5px; }
  .stash-row span { overflow-wrap: anywhere; }
  .stash-row small { font-family: var(--font-mono); color: var(--color-muted); }
  .stash-row:hover, .stash-file:hover { background: var(--color-raised); }
  .stash-row[aria-pressed=true], .stash-file[aria-pressed=true] { background: var(--color-selection); }
  .stash-file {
    display: grid;
    grid-template-columns: 1.5em minmax(0, 1fr) auto;
    align-items: baseline;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 6px;
    text-align: left;
  }
  .stash-file code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; }
  .stash-file small { font-size: 12px; color: var(--color-muted); }
</style>
