<script lang="ts">
  import { FolderOpen, Minus, Plus, Trash2 } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { buildFileTree } from '../../git/file-tree';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import FileStatusBadge from '../../components/ui/FileStatusBadge.svelte';
  import type { FileTreeNode } from '../../git/file-tree';
  import type { ChangedFile } from '../../types/git';
  import { toasts } from '../../stores/toast.svelte';
  let { onaction, ondelete, onexport, query = $bindable(''), reviewArea = $bindable(null) }: {
    onaction: (action: string) => void;
    ondelete: (paths: string[]) => void;
    onexport: (paths: string[], area: 'staged' | 'unstaged') => void;
    query?: string;
    reviewArea?: 'staged' | 'partial' | null;
  } = $props();
  let layout = $state('list');
  let choosing = $state(false);
  let selected = $state<Record<string, string[]>>({});
  const all = $derived(checkoutStore.changedFiles);
  const groups = $derived({
    conflicts: all.filter(file => file.conflicts),
    unstaged: all.filter(file => !file.conflicts && !file.staged && !file.untracked),
    staged: all.filter(file => file.staged),
    untracked: all.filter(file => file.untracked)
  });
  const shown = $derived.by(() => {
    if (!reviewArea || checkoutStore.action?.operation) return groups;
    if (reviewArea === 'staged') return { staged: groups.staged };
    const partiallyStaged = new Set([...groups.unstaged, ...groups.untracked].map(file => file.path));
    return { staged: groups.staged.filter(file => partiallyStaged.has(file.path)) };
  });
  let pending = $state(false);

  $effect(() => {
    checkoutStore.id;
    choosing = false;
    selected = {};
    query = '';
    reviewArea = null;
  });

  function toggleSelection(group: string, path: string, checked: boolean) {
    const paths = selected[group] ?? [];
    selected[group] = checked ? [...paths, path] : paths.filter(item => item !== path);
  }

  async function applySelection(group: string, paths: string[]) {
    if (pending || !paths.length) return;
    pending = true;
    try {
      await checkoutStore.stageBatch(paths, group === 'staged');
      selected[group] = [];
    } catch (cause) {
      toasts.notifyError(cause);
    } finally { pending = false; }
  }

  async function stageFile(file: ChangedFile) {
    if (pending) return;
    pending = true;
    try {
      if (file.staged) await checkoutStore.unstage(file.path);
      else await checkoutStore.stage(file.path);
    } catch (error) {
      toasts.notifyError(error);
    } finally { pending = false; }
  }
</script>
<PaneHeader title="Changed files" count={all.length}>
  {#snippet trailing()}<SegmentedControl label="File list layout" bind:value={layout} options={[{value:'list',label:'List'},{value:'tree',label:'Tree'}]} />{/snippet}
</PaneHeader>
<div class="changed-filter"><SearchInput id="changedFileSearch" shortcut="/" bind:value={query} label="Find changed files" placeholder="Filter files…" onkeydown={(event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    document.querySelector<HTMLButtonElement>('.changed-file')?.focus();
  }
}} />
  {#if reviewArea}<button onclick={() => reviewArea = null}>Show all</button>{/if}
  {#if !checkoutStore.action?.operation}
    <button aria-pressed={choosing} disabled={pending || checkoutStore.busy} onclick={() => { choosing = !choosing; selected = {}; }}>Select files</button>
  {/if}
  {#if checkoutStore.selectedFile}
    <button disabled={pending || checkoutStore.busy} onclick={() => onexport([checkoutStore.selectedFile], checkoutStore.selectedArea)}>Export patch…</button>
  {/if}
  <button disabled={!groups.unstaged.length || !!checkoutStore.action?.operation || checkoutStore.busy || pending} onclick={() => onaction('discard')}>Discard…</button>
</div>

<style>
  .changed-filter { flex-wrap: wrap; }
  .changed-filter > button { white-space: nowrap; }
  .changed-file-row > input { margin-inline-start: 10px; }
</style>
<div class="changed-files-scroll">
  {#snippet row(file: ChangedFile, label: string, group: string)}
    {@const area = file.staged ? 'staged' : 'unstaged'}
    <div class="changed-file-row">
      {#if choosing && !file.conflicts && !checkoutStore.action?.operation}
        <input type="checkbox" checked={selected[group]?.includes(file.path) ?? false}
          aria-label={`Select ${group} ${file.path}`} disabled={pending || checkoutStore.busy}
          onchange={(event) => toggleSelection(group, file.path, event.currentTarget.checked)} />
      {/if}
      <button
        class="changed-file"
        class:selected={checkoutStore.selectedFile === file.path && checkoutStore.selectedArea === area}
        title={file.path}
        aria-label={file.conflicts ? `Resolve conflict in ${file.path}` : undefined}
        onclick={() => file.conflicts ? onaction(`conflict:${file.path}`) : checkoutStore.selectFile(file.path, area)}
      ><FileStatusBadge status={file.status} /><span>{label}</span></button>
      {#if !file.conflicts && !checkoutStore.action?.operation}
        <button class="file-action" title={`${file.staged ? 'Unstage' : 'Stage'} file: ${file.path}`}
          aria-label={`${file.staged ? 'Unstage' : 'Stage'} ${file.path}`} disabled={pending || checkoutStore.busy} onclick={() => stageFile(file)}>
          {#if file.staged}<Minus size={13} />{:else}<Plus size={13} />{/if}
        </button>
        {#if file.untracked}
          <button class="file-action" title={`Delete untracked file: ${file.path}`} aria-label={`Delete untracked file: ${file.path}`}
            disabled={pending || checkoutStore.busy} onclick={() => ondelete([file.path])}><Trash2 size={13} /></button>
        {/if}
      {/if}
    </div>
  {/snippet}
  {#snippet renderNode(node: FileTreeNode, group: string)}
      {#if node.folder}
        <details open><summary><FolderOpen size={14} />{node.name}</summary>
          <div class="tree-children">{#each node.children as child}{@render renderNode(child, group)}{/each}</div>
        </details>
      {/if}
      {#if node.file}
        {@render row(node.file, node.name, group)}
      {/if}
  {/snippet}
  {#each Object.entries(shown) as [group, files]}
      {@const matches = files.filter(file => file.path.toLowerCase().includes(query.trim().toLowerCase()))}
      {@const paths = matches.filter(file => selected[group]?.includes(file.path)).map(file => file.path)}
      {#if matches.length}
        <section class="change-group">
          <header><span>{group[0].toUpperCase() + group.slice(1)}</span><span>{matches.length}</span></header>
          {#if choosing && group !== 'conflicts' && !checkoutStore.action?.operation}
            <div class="changed-filter">
              <label><input type="checkbox" checked={paths.length === matches.length} disabled={pending || checkoutStore.busy}
                onchange={(event) => selected[group] = event.currentTarget.checked ? matches.map(file => file.path) : []} /> Select shown</label>
              <button disabled={!paths.length || pending || checkoutStore.busy} onclick={() => applySelection(group, paths)}>
                {group === 'staged' ? 'Unstage selected' : 'Stage selected'}
              </button>
              {#if group === 'untracked'}
                <button disabled={!paths.length || pending || checkoutStore.busy} onclick={() => ondelete(paths)}>Delete selected…</button>
              {/if}
              <button disabled={!paths.length || pending || checkoutStore.busy} onclick={() => onexport(paths, group === 'staged' ? 'staged' : 'unstaged')}>Export selected…</button>
            </div>
          {/if}
          {#if layout === 'tree'}
            {#each buildFileTree(matches) as node}{@render renderNode(node, group)}{/each}
          {:else}
            {#each matches as file (file.path)}{@render row(file, file.path, group)}{/each}
          {/if}
        </section>
      {/if}
  {/each}
</div>
