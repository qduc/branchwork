<script lang="ts">
  import { FileCode2, Copy, MoreHorizontal } from '@lucide/svelte';
  import type { CommitRow, PagedFilesResponse } from '../../types/git';
  import { BranchworkClient } from '../../api/client';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import FileStatusBadge from '../../components/ui/FileStatusBadge.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import PaginationBar from '../../components/ui/PaginationBar.svelte';
  let { checkoutId, commit, onaction, ondiff }: {
    checkoutId: string;
    commit: CommitRow | null;
    onaction: (action: string) => void;
    ondiff: (id: string, path: string, parent?: string, oldPath?: string) => void;
  } = $props();
  let files = $state<PagedFilesResponse | null>(null);
  let query = $state('');
  let folderOpen = $state(false);
  let directory = $state('');
  let folderInput = $state('');
  let parent = $state('');
  let parents = $state<{ parents: string[]; subjects: Record<string, string> } | null>(null);
  let page = $state(0);
  let loading = $state(false);
  let error = $state('');
  const commitId = $derived(commit?.id);
  $effect(() => {
    const client = new BranchworkClient(checkoutId);
    const id = commitId;
    let cancelled = false;
    query = '';
    directory = folderInput = parent = '';
    parents = null;
    page = 0;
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
  async function copy() { if (commitId) await navigator.clipboard.writeText(commitId); }
</script>
<section class="commit-inspector">
  <PaneHeader title="Commit">
    {#snippet trailing()}<IconButton label="Copy commit ID" size="sm" onclick={copy}><Copy size={14} /></IconButton><IconButton label="Commit actions" size="sm" onclick={() => onaction('commit-actions')}><MoreHorizontal size={14} /></IconButton>{/snippet}
  </PaneHeader>
  {#if commit}
    <div class="commit-details"><div class="hash">{commit.id.slice(0, 12)}</div><h2>{commit.subject}</h2><div class="commit-meta"><span class="avatar">{commit.author.slice(0, 1)}</span><span>{commit.author}<br /><small>{new Date(commit.date).toLocaleString()}</small></span></div><div class="inline-actions"><button onclick={() => onaction(`tree:${commit.id}`)}>Browse tree</button><button onclick={() => onaction('compare')}>Compare</button></div></div>
    {#if parents && parents.parents.length > 1}
      <label class="inspector-filter">Compare against parent
        <select value={parent || parents.parents[0]} onchange={(event) => { parent = event.currentTarget.value; page = 0; }}>
          {#each parents.parents as id}<option value={id}>{id.slice(0, 12)} {parents.subjects[id] ?? ''}</option>{/each}
        </select>
      </label>
    {/if}
    <div class="files-heading"><span>Changed files</span><button aria-expanded={folderOpen} onclick={() => folderOpen = !folderOpen}>Filter by folder</button></div>
    {#if folderOpen}
      <form class="inspector-filter" onsubmit={(event) => { event.preventDefault(); directory = folderInput.trim().replace(/\/+$/, ''); page = 0; }}>
        <label>Folder path<input bind:value={folderInput} /></label><button type="submit">Apply</button>
        {#if directory}<button type="button" onclick={() => { directory = folderInput = ''; page = 0; }}>Clear</button>{/if}
      </form>
    {/if}
    <SearchInput bind:value={query} label="Find changed files" oninput={() => page = 0} />
    <div class="commit-files">
      {#if loading}<p class="empty-inline">Loading files…</p>
      {:else if error}<p class="empty-inline" role="alert">{error}</p>
      {:else if files}
        {#each files.files as file}
          <button onclick={() => ondiff(commit.id, file.path, parent, file.oldPath)}><FileCode2 size={14} /><span>{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</span><FileStatusBadge status={file.status} /></button>
        {:else}<p class="empty-inline">No changed files.</p>{/each}
      {/if}
    </div>
    {#if files && files.pages > 1}
      <PaginationBar page={files.page + 1} pages={files.pages} previous={files.page > 0} next={files.page + 1 < files.pages}
        onprevious={() => page--} onnext={() => page++} />
    {/if}
  {:else}<p class="empty-inline">Select a commit to inspect it.</p>{/if}
</section>
