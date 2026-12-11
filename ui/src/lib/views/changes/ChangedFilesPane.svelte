<script lang="ts">
  import { Folder, FolderOpen, List, Plus, Minus } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { buildFileTree, filterFileTree } from '../../git/file-tree';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import FileStatusBadge from '../../components/ui/FileStatusBadge.svelte';
  import type { FileTreeNode } from '../../git/file-tree';
  let { onaction }: { onaction: (action: string) => void } = $props();
  let query = $state('');
  let layout = $state('list');
  const all = $derived(checkoutStore.changedFiles);
  const tree = $derived(filterFileTree(buildFileTree(all), query));
  const groups = $derived({
    conflicts: all.filter(file => file.conflicts),
    unstaged: all.filter(file => !file.staged && !file.untracked),
    staged: all.filter(file => file.staged),
    untracked: all.filter(file => file.untracked)
  });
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
  {#if layout === 'tree'}
    {#each tree as node}
      {#snippet renderNode(node: FileTreeNode)}
        {#if node.folder}<details open><summary><FolderOpen size={14} />{node.name}</summary><div class="tree-children">{#each node.children as child}{@render renderNode(child)}{/each}</div></details>
        {:else}<button class="changed-file" class:selected={checkoutStore.selectedFile === node.path} title={node.path} onclick={() => checkoutStore.selectFile(node.path, node.file?.staged ? 'staged' : 'unstaged')}><FileStatusBadge status={node.file?.status} /><span>{node.name}</span></button>{/if}
      {/snippet}
      {@render renderNode(node)}
    {/each}
  {:else}
    {#each Object.entries(groups) as [group, files]}{#if files.length}<section class="change-group"><header><span>{group === 'untracked' ? 'Untracked' : group[0].toUpperCase() + group.slice(1)}</span><span>{files.length}</span></header>{#each files.filter(file => file.path.toLowerCase().includes(query.toLowerCase())) as file}<div class="changed-file-row"><button class="changed-file" class:selected={checkoutStore.selectedFile === file.path} title={file.path} onclick={() => checkoutStore.selectFile(file.path, file.staged ? 'staged' : 'unstaged')}><FileStatusBadge status={file.status} /><span>{file.path}</span></button>{#if file.staged}<button class="file-action" title={`Unstage file: ${file.path}`} aria-label={`Unstage ${file.path}`} onclick={() => checkoutStore.unstage(file.path).catch(error => checkoutStore.error = error.message)}><Minus size={13} /></button>{:else if !file.untracked}<button class="file-action" title={`Stage file: ${file.path}`} aria-label={`Stage ${file.path}`} onclick={() => checkoutStore.stage(file.path).catch(error => checkoutStore.error = error.message)}><Plus size={13} /></button>{/if}</div>{/each}</section>{/if}{/each}
  {/if}
</div>
