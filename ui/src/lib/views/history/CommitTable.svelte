<script lang="ts">
  import { tick } from 'svelte';
  import { logColumnLabels, logRowHeights, preferences, type LogColumn } from '../../stores/preferences.svelte';
  import type { CommitRow } from '../../types/git';
  import { computeCommitGraph } from '../../git/graph';
  import CommitGraphCell from './CommitGraphCell.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import { logBranchInfo } from '../checkout/branchInfo.svelte';
  import { commitActions } from '../../git/commitActions';
  const branchInfo = logBranchInfo();
  let { rows, selected, head, onselect, onaction, onauthor, onboundary, onfiles, batch, onbatch, onpage }: {
    rows: CommitRow[];
    batch?: string[];
    onbatch?: (id: string, range?: boolean) => void;
    onpage?: () => void;
    selected?: string;
    head?: string;
    onselect: (row: CommitRow) => void;
    onaction: (action: string) => void;
    onfiles?: () => void;
    onauthor?: (author: string) => void;
    onboundary?: (step: -1 | 1) => void;
  } = $props();
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const graph = $derived(computeCommitGraph(rows, logRowHeights[preferences.rowDensity]));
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
    if (event.target !== event.currentTarget || event.isComposing || event.defaultPrevented) return;
    if (onpage && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      if (!event.repeat) onpage();
      return;
    }
    if (batch && onbatch && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) onbatch(rows[index].id, true);
      return;
    }
    if (event.key === ' ' && onbatch && (batch || event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (!event.repeat) onbatch(rows[index].id);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) onselect(rows[index]);
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'Enter') {
      event.preventDefault();
      onfiles?.();
      return;
    }
    const visible = Math.max(1, Math.floor((table.parentElement?.clientHeight ?? 0) / graph.rowHeight) - 1);
    const moves: Record<string, number> = {
      ArrowUp: index - 1, ArrowDown: index + 1, PageUp: index - visible, PageDown: index + visible,
      Home: 0, End: rows.length - 1,
    };
    if (!Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(rows.length - 1, moves[event.key]));
    if (index === next && moves[event.key] !== next) {
      onboundary?.(moves[event.key] < 0 ? -1 : 1);
      return;
    }
    onselect(rows[next]);
    table.querySelectorAll<HTMLElement>('.commit-row')[next]?.focus();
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
  role="grid" aria-label="Commit history" aria-readonly="true">
  <div class="commit-head" role="row">
    <span aria-hidden="true"></span>
    <div role="columnheader">
      <ActionContextMenu label="Commit log columns" items={columnItems}>
        {#snippet children(openAt)}
          <button bind:this={columnMenuButton} class="commit-subject-heading" aria-haspopup="menu"
            aria-label="Commit log columns" aria-keyshortcuts="Shift+F10" title="Show or hide columns" onclick={event => openAt(event.currentTarget)}>Commit</button>
        {/snippet}
      </ActionContextMenu>
    </div>
    {#each columns as column, index (column)}
      <div role="columnheader" data-column={column}>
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
      </div>
    {/each}
  </div>
  {#each rows as row, index (row.id)}
    {@const labels = refs(row.refs)}
    {@const extra = Math.max(0, labels.length - 1) + (row.hiddenRefs ?? 0)}
    <ActionContextMenu label={row.id.slice(0, 10)} items={commitActions(row, head, action => { onselect(row); onaction(action); }, onauthor, selected, branchInfo?.worktree)}>
      <div class="commit-row" class:selected={selected === row.id} role="row" aria-selected={selected === row.id}
        tabindex={selected === row.id || (!selected && index === 0) ? 0 : -1}
        onkeydown={(event) => navigate(event, index)} onclick={event => {
          if (batch && event.shiftKey) onbatch?.(row.id, true);
          else onselect(row);
        }} aria-keyshortcuts="Shift+F10 Control+Space Meta+Space Control+A Meta+A Shift+Enter">
        <CommitGraphCell {graph} {index} />
        <span class="commit-subject" role="gridcell">
          {#if batch}
            <input type="checkbox" aria-label={`Select ${row.subject} (${row.id.slice(0, 10)})`} tabindex="-1"
              checked={batch.includes(row.id)} disabled={batch.length >= 50 && !batch.includes(row.id)}
              onclick={(event) => {
                event.stopPropagation();
                // Shift can include an already checked row, or exceed the selection limit.
                event.currentTarget.checked = batch.includes(row.id);
                onbatch?.(row.id, event.shiftKey);
                event.currentTarget.closest<HTMLElement>('.commit-row')?.focus();
              }}
              />
          {/if}
          <span class="subject-text" title={row.subject}>{row.subject}</span>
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
            <span role="gridcell" class="person" title={row.author}>{row.author}</span>
          {:else if column === 'date'}
            <span role="gridcell" class="date" title={new Date(row.date).toLocaleString()}>{formatDate(row.date)}</span>
          {:else}
            <span role="gridcell" class="oid">{row.id.slice(0, 7)}</span>
          {/if}
        {/each}
      </div>
    </ActionContextMenu>
  {/each}
</div>

<style>
  .commit-subject input { flex: none; width: 14px; height: 14px; min-height: 0; margin: 0; accent-color: var(--color-accent); }
  .subject-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
