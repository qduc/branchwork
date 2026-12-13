<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { ToolPosition } from '../../stores/toolTabs.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { BranchworkClient } from '../../api/client';
  import type { LineInspectionTarget } from '../../types/git';

  type BlameRow = { id: string; line: number; originalLine: number; author: string; subject: string; text: string };
  type HistoryRow = { id: string; author: string; subject: string };
  type Result = { kind: 'blame'; rows: BlameRow[] } | { kind: 'line-history'; rows: HistoryRow[]; truncated: boolean };

  let { position, checkoutId, target, oncommit }: {
    position?: ToolPosition;
    checkoutId: string;
    target: LineInspectionTarget;
    oncommit: (id: string) => void;
  } = $props();
  let start = $state<number | undefined>(1);
  let end = $state<number | undefined>(1);
  let result = $state<Result | null>(null);
  let loading = $state(false);
  let error = $state('');
  let request: AbortController | undefined;
  const rangeValid = $derived(start !== undefined && end !== undefined && Number.isSafeInteger(start)
    && Number.isSafeInteger(end) && start > 0 && end >= start && end - start < 200);

  let mode: Result['kind'] | undefined;
  onMount(() => {
    const saved = position?.lines;
    ({ start, end } = saved ?? target);
    if (!saved) void inspect('blame');
    else if (saved.mode) void inspect(saved.mode);
  });
  onDestroy(() => {
    request?.abort();
    if (position) position.lines = { start, end, mode };
  });

  function clearResults() {
    mode = undefined;
    request?.abort();
    loading = false;
    result = null;
    error = '';
  }

  async function inspect(op: Result['kind']) {
    if (!rangeValid) return;
    clearResults();
    mode = op;
    request = new AbortController();
    const { signal } = request;
    loading = true;
    const client = new BranchworkClient(checkoutId);
    const params = { op, ref: target.ref, path: target.path, start, end };
    try {
      if (op === 'blame') {
        const data = await client.inspect<{ rows: BlameRow[] }>(params, signal);
        if (!signal.aborted) result = { kind: op, rows: data.rows };
      } else {
        const data = await client.inspect<{ rows: HistoryRow[]; truncated: boolean }>(params, signal);
        if (!signal.aborted) result = { kind: op, rows: data.rows, truncated: data.truncated };
      }
    } catch (cause) {
      if (!signal.aborted) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (!signal.aborted) loading = false;
    }
  }
</script>

<Modal title="Line inspection" subtitle={`${target.path} · ${target.ref.slice(0, 12)}`} inline={true} size="fullscreen" {error}>
  <div class="range">
    <label>Start line<input type="number" min="1" oninput={clearResults} bind:value={start} /></label>
    <label>End line<input type="number" min="1" oninput={clearResults} bind:value={end} /></label>
    <Button variant="primary" onclick={() => inspect('blame')} disabled={!rangeValid}>Show blame</Button>
    <Button onclick={() => inspect('line-history')} disabled={!rangeValid}>Show line history</Button>
  </div>
  {#if !rangeValid}<p>Choose an ordered range of up to 200 lines.</p>{/if}
  {#if loading}<p role="status">Inspecting lines…</p>{/if}
  {#if result?.kind === 'blame'}
    <h3>Blame</h3>
    <div class="workflow-list">
      {#each result.rows as row}
        <div class="attribution"><Button size="sm" onclick={() => oncommit(row.id)}>{row.id.slice(0, 12)}</Button><span>Line {row.line} · {row.author} · {row.subject}</span><pre>{row.text}</pre></div>
      {:else}<p>No blame results.</p>{/each}
    </div>
  {:else if result?.kind === 'line-history'}
    <h3>Line history</h3>
    <ul class="workflow-list">
      {#each result.rows as row}
        <li class="attribution"><Button size="sm" onclick={() => oncommit(row.id)}>{row.id.slice(0, 12)}</Button><span>{row.subject} · {row.author}</span></li>
      {:else}<li>No commits found for these lines.</li>{/each}
    </ul>
    {#if result.truncated}<p class="muted">Showing the latest 50 commits that affected this range.</p>{/if}
  {/if}
</Modal>
<style>
  .range, .range label { display: flex; align-items: center; gap: 6px; }
  .range { flex-wrap: wrap; margin-bottom: 12px; }
  .range input { width: 9ch; }
  .workflow-list { max-height: none; min-width: 0; align-content: start; }
  .attribution { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 2px 8px; padding: 4px; border-bottom: 1px solid var(--color-line); overflow-wrap: anywhere; }
  .attribution pre { grid-column: 1 / -1; margin: 0; white-space: pre-wrap; font: 13px/1.5 var(--font-mono); }
</style>
