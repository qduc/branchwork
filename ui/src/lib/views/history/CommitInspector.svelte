<script lang="ts">
  import { untrack } from 'svelte';
  import { savedInspector, type InspectorState } from '../../stores/historySession';
  import { copyText } from '../../clipboard';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import { commitActions } from '../../git/commitActions';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { FileCode2, Copy, MoreHorizontal, FolderSearch } from '@lucide/svelte';
  import type { CommitRow, PagedFilesResponse } from '../../types/git';
  import { BranchworkClient } from '../../api/client';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import FileStatusBadge from '../../components/ui/FileStatusBadge.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import PaginationBar from '../../components/ui/PaginationBar.svelte';
  let { openSelectedDiff = $bindable(), checkoutId, commit, onaction, ondiff, onstate }: {
    openSelectedDiff?: () => void;
    checkoutId: string;
    commit: CommitRow | null;
    onaction: (action: string) => void;
    onstate?: (commit: string, state: InspectorState, record: boolean) => void;
    ondiff: (id: string, path: string, parent?: string, oldPath?: string, pin?: boolean) => void;
  } = $props();
  // The parent keys the inspector by the exact inspected commit.
  const saved = untrack(() => commit && savedInspector(checkoutId, commit.id));
  let files = $state<PagedFilesResponse | null>(null);
  let query = $state(saved?.query ?? '');
  let folderOpen = $state(Boolean(saved?.directory));
  let directory = $state(saved?.directory ?? '');
  let folderInput = $state(saved?.directory ?? '');
  let parent = $state(saved?.parent ?? '');
  let parents = $state<{ parents: string[]; subjects: Record<string, string> } | null>(null);
  let page = $state(saved?.page ?? 0);
  let loading = $state(false);
  let error = $state('');
  let activePath = $state(saved?.path ?? '');
  function remember(record = false) {
    if (commitId) onstate?.(commitId, { query, directory, parent, page, path: activePath }, record);
  }
  function selectPath(path: string) {
    if (activePath === path) return;
    activePath = path;
    remember(true);
  }
  $effect(() => {
    const id = commit?.id;
    const file = activePath ? files?.files.find(item => item.path === activePath) : files?.files[0];
    openSelectedDiff = id && file && !loading ? () => ondiff(id, file.path, parent, file.oldPath) : undefined;
    return () => { openSelectedDiff = undefined; };
  });
  const commitId = $derived(commit?.id);
  $effect(() => {
    const client = new BranchworkClient(checkoutId);
    const id = commitId;
    let cancelled = false;
    if (id) void client.getCommitParents(id, true)
      .then(value => { if (!cancelled) parents = value; })
      .catch(() => {});
    return () => { cancelled = true; };
  });
  $effect(() => {
    if (!commitId) return;
    const job = new BranchworkClient(checkoutId).readCommitFiles(commitId, { filePage: page, q: query, directory, parent });
    let settled = false;
    loading = true;
    error = '';
    files = null;
    void job.run.then(async response => {
      if (!response.ok) throw new Error(await response.text());
      const result = await response.json() as PagedFilesResponse;
      if (!job.controller.signal.aborted) files = result;
    }).catch(cause => {
      if (!job.controller.signal.aborted) error = cause instanceof Error ? cause.message : String(cause);
    }).finally(() => {
      settled = true;
      if (!job.controller.signal.aborted) loading = false;
    });
    return () => { if (!settled) job.cancel(); };
  });
  function navigateFiles(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const file = event.currentTarget;
    if (event.key === 'ArrowLeft') file.closest('.history-view')?.querySelector<HTMLButtonElement>('.commit-row.selected')?.focus();
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const rows = Array.from(file.closest('.commit-files')?.querySelectorAll<HTMLButtonElement>('button[data-path]') ?? []);
      rows[rows.indexOf(file) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    } else return;
    event.preventDefault();
  }
  async function copy() { if (commitId) await copyText(commitId, 'Commit ID'); }
</script>
<section class="commit-inspector">
  {#if commit}
    {@const selected = commit}
    <SplitPanes storageKey="commit-details" ratio={0.70}>
      {#snippet first()}
        <div class="inspector-list">
          <PaneHeader title="Changed files">
            {#snippet trailing()}
              <IconButton label="Filter by folder" size="sm" active={folderOpen || !!directory} onclick={() => folderOpen = !folderOpen}><FolderSearch size={15}/></IconButton>
            {/snippet}
          </PaneHeader>
          {#if parents && parents.parents.length > 1}
            <label class="inspector-filter">Compare against parent
              <select value={parent || parents.parents[0]} onchange={(event) => { parent = event.currentTarget.value; page = 0; activePath = ''; remember(); }}>
                {#each parents.parents as id}<option value={id}>{id.slice(0, 12)} {parents.subjects[id] ?? ''}</option>{/each}
              </select>
            </label>
          {/if}
          {#if folderOpen}
            <form class="inspector-filter" onsubmit={(event) => { event.preventDefault(); directory = folderInput.trim().replace(/\/+$/, ''); page = 0; remember(); }}>
              <label>Folder path<input bind:value={folderInput} /></label><button type="submit">Apply</button>
              {#if directory}<button type="button" onclick={() => { directory = folderInput = ''; page = 0; remember(); }}>Clear</button>{/if}
            </form>
          {/if}
          <SearchInput bind:value={query} label="Find changed files" placeholder="Find file" oninput={(value) => { query = value; page = 0; remember(); }} />
          <div class="commit-files">
            {#if loading}<p class="empty-inline">Loading files…</p>
            {:else if error}<p class="empty-inline" role="alert">{error}</p>
            {:else if files}
              {#each files.files as file (file.path)}
                {@const slash = file.path.lastIndexOf('/')}
                <ActionContextMenu label={file.path} items={[
                  { label: 'Show diff', action: () => { selectPath(file.path); ondiff(selected.id, file.path, parent, file.oldPath); } },
                  { label: 'Open in pinned tab', action: () => { selectPath(file.path); ondiff(selected.id, file.path, parent, file.oldPath, true); } },
                  { label: 'Copy path', action: () => copyText(file.path, 'Path') }
                ]}>
                <button data-path={file.path} title={file.path} aria-current={activePath === file.path}
                  onfocus={() => selectPath(file.path)} onkeydown={navigateFiles}
                  onclick={() => { selectPath(file.path); ondiff(selected.id, file.path, parent, file.oldPath); }}>

                  <FileCode2 size={14} />
                  <span class="file-name" class:added={file.status?.includes('A')} class:deleted={file.status?.includes('D')}>
                    {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path.slice(slash + 1)}
                  </span>
                  {#if !file.oldPath && slash >= 0}<span class="file-dir">{file.path.slice(0, slash)}</span>{/if}
                  <FileStatusBadge status={file.status} />
                </button>
                </ActionContextMenu>
              {:else}<p class="empty-inline">No changed files.</p>{/each}
            {/if}
          </div>
          {#if files && files.pages > 1}
            <PaginationBar page={files.page + 1} pages={files.pages} previous={files.page > 0} next={files.page + 1 < files.pages}
              onprevious={() => { page--; activePath = ''; remember(); }} onnext={() => { page++; activePath = ''; remember(); }} />
          {/if}
        </div>
      {/snippet}
      {#snippet second()}
        <div class="commit-details">
          <div class="commit-tools">
            <span class="hash">{selected.id.slice(0, 12)}</span>
            <IconButton label="Copy commit ID" size="sm" onclick={copy}><Copy size={14} /></IconButton>
            <ActionContextMenu label="Commit actions" items={commitActions(selected.id, checkoutStore.status?.head, onaction)}>
              {#snippet children(openAt)}
                <IconButton label="Commit actions" size="sm" onclick={(event) => openAt(event.currentTarget as HTMLElement)}><MoreHorizontal size={15} /></IconButton>
              {/snippet}
            </ActionContextMenu>
          </div>
          <h2>{selected.subject}</h2>
          <div class="commit-meta">{selected.author} · {new Date(selected.date).toLocaleString()}</div>
          <div class="inline-actions">
            <button onclick={() => onaction(`tree:${selected.id}`)}>Browse tree</button>
            <button onclick={() => onaction('compare')}>Compare</button>
          </div>
        </div>
      {/snippet}
    </SplitPanes>
  {:else}<p class="empty-inline">Select a commit to inspect it.</p>{/if}
</section>
