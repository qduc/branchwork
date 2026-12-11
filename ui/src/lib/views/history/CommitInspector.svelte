<script lang="ts">
  import { FileCode2, TreePine, Copy, MoreHorizontal } from '@lucide/svelte';
  import type { CommitRow, PagedFilesResponse } from '../../types/git';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { BranchworkClient } from '../../api/client';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import FileStatusBadge from '../../components/ui/FileStatusBadge.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { onMount } from 'svelte';
  let { commit, onaction, ondiff }: { commit: CommitRow | null; onaction: (action: string) => void; ondiff: (path: string) => void } = $props();
  let files = $state<PagedFilesResponse>({ files: [], total: 0, page: 1, pages: 1 });
  let query = $state('');
  let loading = $state(false);
  $effect(() => { if (commit?.id) void load(commit.id); });
  async function load(id: string) {
    loading = true;
    try { files = await new BranchworkClient(checkoutStore.id).getCommitFiles(id, { q: query }); }
    catch { files = { files: [], total: 0, page: 0, pages: 1 }; }
    finally { loading = false; }
  }
  async function copy() { if (commit) { await navigator.clipboard.writeText(commit.id); } }
</script>
<section class="commit-inspector">
  <PaneHeader title="Commit">
    {#snippet trailing()}<IconButton label="Copy commit ID" size="sm" onclick={copy}><Copy size={14} /></IconButton><IconButton label="Commit actions" size="sm" onclick={() => onaction('commit-actions')}><MoreHorizontal size={14} /></IconButton>{/snippet}
  </PaneHeader>
  {#if commit}
    <div class="commit-details"><div class="hash">{commit.id.slice(0, 12)}</div><h2>{commit.subject}</h2><div class="commit-meta"><span class="avatar">{commit.author.slice(0, 1)}</span><span>{commit.author}<br /><small>{new Date(commit.date).toLocaleString()}</small></span></div><div class="inline-actions"><button onclick={() => onaction('tree')}>Browse tree</button><button onclick={() => onaction('compare')}>Compare</button></div></div>
    <div class="files-heading"><span>Changed files</span><button onclick={() => onaction('folder-filter')}>Filter</button><IconButton label="Browse tree" size="sm" onclick={() => onaction('tree')}><TreePine size={14} /></IconButton></div>
    <SearchInput bind:value={query} label="Find changed files" oninput={() => commit && load(commit.id)} />
    <div class="commit-files">{#if loading}<p class="empty-inline">Loading files…</p>{:else}{#each files.files.filter(file => file.path.toLowerCase().includes(query.toLowerCase())) as file}<button onclick={() => ondiff(file.path)}><FileCode2 size={14} /><span>{file.path}</span><FileStatusBadge status={file.status} /></button>{:else}<p class="empty-inline">No changed files.</p>{/each}{/if}</div>
  {:else}<p class="empty-inline">Select a commit to inspect it.</p>{/if}
</section>
