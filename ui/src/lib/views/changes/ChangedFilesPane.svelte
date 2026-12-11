<script lang="ts">
  import { FolderOpen, Minus, Plus } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { buildFileTree, filterFileTree } from '../../git/file-tree';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import FileStatusBadge from '../../components/ui/FileStatusBadge.svelte';
  import type { FileTreeNode } from '../../git/file-tree';
  import type { ChangedFile } from '../../types/git';
  let { onaction }: { onaction: (action: string) => void } = $props();
  let query = $state('');
  let layout = $state('list');
  const all = $derived(checkoutStore.changedFiles);
  const tree = $derived(filterFileTree(buildFileTree(all), query));
  const groups = $derived({
    conflicts: all.filter(file => file.conflicts),
    unstaged: all.filter(file => !file.conflicts && !file.staged && !file.untracked),
    staged: all.filter(file => file.staged),
    untracked: all.filter(file => file.untracked)
  });

  async function stageFile(file: ChangedFile) {
    try {
      if (file.staged) await checkoutStore.unstage(file.path);
      else await checkoutStore.stage(file.path);
    } catch (error) {
      checkoutStore.error = error instanceof Error ? error.message : String(error);
    }
  }
</script>
<PaneHeader title="Changed files" count={all.length}>
  {#snippet trailing()}<SegmentedControl label="File list layout" bind:value={layout} options={[{value:'list',label:'List'},{value:'tree',label:'Tree'}]} />{/snippet}
</PaneHeader>
<div class="changed-filter"><SearchInput id="changedFileSearch" bind:value={query} label="Find changed files" placeholder="Filter files…" onkeydown={(event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    document.querySelector<HTMLButtonElement>('.changed-file')?.focus();
  }
}} /><button onclick={() => onaction('discard')}>Discard…</button></div>
<div class="changed-files-scroll">
  {#snippet row(file: ChangedFile, label: string)}
    {@const area = file.staged ? 'staged' : 'unstaged'}
    <div class="changed-file-row">
      <button
        class="changed-file"
        class:selected={checkoutStore.selectedFile === file.path && checkoutStore.selectedArea === area}
        title={file.path}
        aria-label={file.conflicts ? `Resolve conflict in ${file.path}` : undefined}
        onclick={() => file.conflicts ? onaction(`conflict:${file.path}`) : checkoutStore.selectFile(file.path, area)}
      ><FileStatusBadge status={file.status} /><span>{label}</span></button>
      {#if !file.conflicts}
        <button class="file-action" title={`${file.staged ? 'Unstage' : 'Stage'} file: ${file.path}`}
          aria-label={`${file.staged ? 'Unstage' : 'Stage'} ${file.path}`} onclick={() => stageFile(file)}>
          {#if file.staged}<Minus size={13} />{:else}<Plus size={13} />{/if}
        </button>
      {/if}
    </div>
  {/snippet}
  {#if layout === 'tree'}
    {#snippet renderNode(node: FileTreeNode)}
      {#if node.folder}
        <details open><summary><FolderOpen size={14} />{node.name}</summary>
          <div class="tree-children">{#each node.children as child}{@render renderNode(child)}{/each}</div>
        </details>
      {:else if node.file}
        {@render row(node.file, node.name)}
      {/if}
    {/snippet}
    {#each tree as node}
      {@render renderNode(node)}
    {/each}
  {:else}
    {#each Object.entries(groups) as [group, files]}
      {@const matches = files.filter(file => file.path.toLowerCase().includes(query.toLowerCase()))}
      {#if matches.length}
        <section class="change-group">
          <header><span>{group[0].toUpperCase() + group.slice(1)}</span><span>{matches.length}</span></header>
          {#each matches as file (file.path)}{@render row(file, file.path)}{/each}
        </section>
      {/if}
    {/each}
  {/if}
</div>
