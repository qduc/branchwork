<script lang="ts">
  import { copyText } from '../../clipboard';
  import { tick } from 'svelte';
  import { logColumnLabels, preferences, type LogColumn } from '../../stores/preferences.svelte';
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
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const heights = { compact: 22, standard: 26, relaxed: 32 };
  const graph = $derived(computeCommitGraph(rows, heights[preferences.rowDensity]));
  let table: HTMLDivElement;
  let columnMenuButton: HTMLButtonElement;
  let draggedColumn = $state<LogColumn>();
  const columns = $derived(preferences.logColumnOrder.filter(column => preferences.logColumns[column]));
  const trackSizes: Record<LogColumn, string> = { author: 'minmax(90px,16%)', date: '99px', hash: '65px' };
  const columnItems = $derived(preferences.logColumnOrder.map(column => ({
    label: `${preferences.logColumns[column] ? 'Hide' : 'Show'} ${logColumnLabels[column]}`,
    action: () => {
      preferences.setLogColumnVisible(column, !preferences.logColumns[column]);
      void tick().then(() => {
        if (!table.contains(document.activeElement)) columnMenuButton.focus({ preventScroll: true });
      });
    },
  })));
  function headerItems(index: number) {
    const column = columns[index];
    return [...columnItems, { label: '', divider: true }, ...([
      ['left', columns[index - 1]], ['right', columns[index + 1]],
    ] as const).map(([direction, target]) => ({
      label: `Move ${logColumnLabels[column]} ${direction}`,
      disabled: !target,
      action: () => {
        preferences.moveLogColumn(column, target);
        void tick().then(() => {
          table.querySelector<HTMLButtonElement>(`button[data-column="${column}"]`)?.focus({ preventScroll: true });
        });
      },
    }))];
  }

  function moveColumn(event: DragEvent, column: LogColumn) {
    if (!draggedColumn) return;
    event.preventDefault();
    preferences.moveLogColumn(draggedColumn, column);
    draggedColumn = undefined;
  }

  function navigate(event: KeyboardEvent, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowRight' || event.key === 'Enter') {
      event.preventDefault();
      table.closest('.history-view')?.querySelector<HTMLButtonElement>('.commit-files button')?.focus();
      return;
    }
    const moves: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1 };
    if (!Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(rows.length - 1, moves[event.key]));
    onselect(rows[next]);
    table.querySelectorAll<HTMLButtonElement>('.commit-row')[next]?.focus();
  }
  function formatDate(value: string) {
    const time = Date.parse(value);
    return Number.isNaN(time) ? value : dateFormat.format(time);
  }
  function refs(value: string) {
    const rank = (ref: string) => ref === 'HEAD' || ref.startsWith('HEAD -> ') ? 0 : ref.startsWith('origin/') ? 2 : 1;
    return value.split(', ').filter(Boolean).sort((a, b) => rank(a) - rank(b));
  }
</script>
<div bind:this={table} class="commit-table" class:has-author={preferences.logColumns.author}
  style:--row-height={`${graph.rowHeight}px`} style:--graph-width={`${graph.width}px`}
  style:--log-columns={columns.map(column => trackSizes[column]).join(' ')}
  role="table" aria-label="Commit history">
  <div class="commit-head" role="row">
    <span aria-hidden="true"></span>
    <ActionContextMenu label="Commit log columns" items={columnItems}>
      {#snippet children(openAt)}
        <button bind:this={columnMenuButton} class="commit-subject-heading" aria-haspopup="menu"
          aria-label="Commit log columns" aria-keyshortcuts="Shift+F10" title="Show or hide columns" onclick={event => openAt(event.currentTarget)}>Commit</button>
      {/snippet}
    </ActionContextMenu>
    {#each columns as column, index (column)}
      <ActionContextMenu label="Commit log columns" items={headerItems(index)}>
        {#snippet children(openAt)}
          <button class="commit-column-heading" data-column={column} draggable="true" aria-haspopup="menu"
            aria-keyshortcuts="Shift+F10" title="Drag to reorder or open column options"
            onclick={event => openAt(event.currentTarget)}
            ondragstart={event => {
              draggedColumn = column;
              event.dataTransfer?.setData('text/plain', column);
              if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
            }}
            ondragover={event => {
              if (!draggedColumn || draggedColumn === column) return;
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            }}
            ondragend={() => draggedColumn = undefined}
            ondrop={event => moveColumn(event, column)}>{logColumnLabels[column]}</button>
        {/snippet}
      </ActionContextMenu>
    {/each}
  </div>
  {#each rows as row, index (row.id)}
    {@const labels = refs(row.refs)}
    {@const extra = Math.max(0, labels.length - 1) + (row.hiddenRefs ?? 0)}
    <ActionContextMenu label={row.id.slice(0, 10) + ' · ' + row.subject} items={[
    { label: 'Compare with HEAD', action: () => { onselect(row); onaction(`compare:${row.id}`); } },
    { label: 'Browse tree', action: () => onaction(`tree:${row.id}`) },
    { label: 'Copy commit ID', action: () => copyText(row.id, 'Commit ID') },
    { label: '', divider: true },
    { label: 'Create branch…', action: () => { onselect(row); onaction(`create-branch:${row.id}`); } },
    { label: 'Cherry-pick', action: () => { onselect(row); onaction('cherry-pick'); } },
    { label: 'Revert', action: () => { onselect(row); onaction('revert'); } },
    { label: 'Edit history…', action: () => { onselect(row); onaction('interactive-rebase'); } },
    { label: 'Reset to this commit…', danger: true, action: () => { onselect(row); onaction(`reset:${row.id}`); } }
  ]}><button class="commit-row" class:selected={selected === row.id} role="row" aria-selected={selected === row.id}
    tabindex={selected === row.id || (!selected && index === 0) ? 0 : -1}
    onkeydown={(event) => navigate(event, index)} onclick={() => onselect(row)} aria-keyshortcuts="Shift+F10">
    <CommitGraphCell {graph} {index} />
    <span class="commit-subject">
      <span title={row.subject}>{row.subject}</span>
      <span class="commit-refs">
        {#each labels.slice(0, 1) as ref}
          <span title={ref} class:head={ref === 'HEAD' || ref.startsWith('HEAD -> ')}
            class:tag={ref.startsWith('tag: ')} class:remote={ref.startsWith('origin/')}>
            {ref.replace(/^HEAD -> |^tag: /, '')}
          </span>
        {/each}
        {#if extra}<small title={row.refs}>+{extra}</small>{/if}
      </span>
    </span>
    {#each columns as column (column)}
      {#if column === 'author'}
        <span class="person" title={row.author}>{row.author}</span>
      {:else if column === 'date'}
        <span class="date" title={new Date(row.date).toLocaleString()}>{formatDate(row.date)}</span>
      {:else}
        <span class="oid">{row.id.slice(0, 7)}</span>
      {/if}
    {/each}
  </button></ActionContextMenu>{/each}
</div>
