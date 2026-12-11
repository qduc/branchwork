<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import type { LineInspectionTarget } from '../types/git';

  type BlameRow = { id: string; line: number; originalLine: number; author: string; subject: string; text: string };
  type HistoryRow = { id: string; author: string; subject: string };
  type Result = { kind: 'blame'; rows: BlameRow[] } | { kind: 'line-history'; rows: HistoryRow[]; truncated: boolean };

  let { open = $bindable(false), checkoutId, target, oncommit }: {
    open?: boolean;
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

  onMount(() => { ({ start, end } = target); });
  onDestroy(() => request?.abort());

  async function inspect(op: Result['kind']) {
    if (!rangeValid) return;
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    loading = true;
    error = '';
    result = null;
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

<Modal title="Line inspection" subtitle={`${target.path} · ${target.ref.slice(0, 12)}`} size="xl" bind:open {error}>
  <div class="inline">
    <label>Start line<input type="number" min="1" bind:value={start} /></label>
    <label>End line<input type="number" min="1" bind:value={end} /></label>
  </div>
  {#if !rangeValid}<p>Choose an ordered range of up to 200 lines.</p>{/if}
  <div class="inline">
    <Button variant="primary" onclick={() => inspect('blame')} disabled={!rangeValid}>Show blame</Button>
    <Button onclick={() => inspect('line-history')} disabled={!rangeValid}>Show line history</Button>
  </div>
  {#if loading}<p role="status">Inspecting lines…</p>{/if}
  {#if result?.kind === 'blame'}
    <h3>Blame</h3>
    <div class="workflow-list">
      {#each result.rows as row}
        <div><Button size="sm" onclick={() => oncommit(row.id)}>{row.id.slice(0, 12)}</Button><span>Line {row.line} · {row.author} · {row.subject}</span><pre>{row.text}</pre></div>
      {:else}<p>No blame results.</p>{/each}
    </div>
  {:else if result?.kind === 'line-history'}
    <h3>Line history</h3>
    <ul>
      {#each result.rows as row}
        <li><Button size="sm" onclick={() => oncommit(row.id)}>{row.id.slice(0, 12)}</Button> {row.subject} · {row.author}</li>
      {:else}<li>No commits found for these lines.</li>{/each}
    </ul>
    {#if result.truncated}<p class="muted">Showing the latest 50 commits that affected this range.</p>{/if}
  {/if}
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
