<script lang="ts">
  import type { CommitRow } from '../../types/git';
  import { computeCommitGraph } from '../../git/graph';
  import CommitGraphCell from './CommitGraphCell.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  let { rows, selected, onselect, onaction }: {
    rows: CommitRow[];
    selected?: string;
    onselect: (row: CommitRow) => void;
    onaction: (action: string) => void;
  } = $props();
  const graph = $derived(computeCommitGraph(rows));
  function refs(value: string) { return value.split(', ').filter(Boolean); }
</script>
<div class="commit-table" style:--graph-width={`${graph.width}px`} role="table" aria-label="Commit history">
  <div class="commit-head" role="row"><span></span><span>Commit</span><span>Author</span><span>Date</span><span>SHA</span></div>
  {#each rows as row, index (row.id)}<ActionContextMenu items={[
    { label: 'Compare with HEAD', action: () => { onselect(row); onaction('compare'); } },
    { label: 'Create branch…', action: () => { onselect(row); onaction(`create-branch:${row.id}`); } },
    { label: 'Cherry-pick', action: () => { onselect(row); onaction('cherry-pick'); } },
    { label: 'Revert', action: () => { onselect(row); onaction('revert'); } },
    { label: 'Edit history…', action: () => { onselect(row); onaction('interactive-rebase'); } },
    { label: 'Reset to this commit…', danger: true, action: () => { onselect(row); onaction(`reset:${row.id}`); } }
  ]}><button class="commit-row" class:selected={selected === row.id} role="row" onclick={() => onselect(row)} aria-keyshortcuts="Shift+F10">
    <CommitGraphCell {graph} {index} /><span class="commit-subject"><span>{row.subject}</span><span class="commit-refs">{#each refs(row.refs) as ref}<span title={ref}>{ref}</span>{/each}{#if row.hiddenRefs}<span>+{row.hiddenRefs}</span>{/if}</span></span>
    <span class="person">{row.author}</span><span class="date">{new Date(row.date).toLocaleDateString()}</span><span class="oid">{row.id.slice(0, 7)}</span>
  </button></ActionContextMenu>{/each}
</div>
