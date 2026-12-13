<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { BranchworkClient } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import type { CompareCommitPage, CompareSummary } from '../../types/git';

  let { initialSide = 'left', oncommit, onsync, onsettings }: {
    initialSide?: 'left' | 'right';
    oncommit: (id: string) => void;
    onsync: () => void;
    onsettings: () => void;
  } = $props();
  let ref = $state('');
  let target = $state('');
  let summary = $state<CompareSummary | null>(null);
  let rows = $state<CompareCommitPage['rows']>([]);
  let side = $state<'left' | 'right'>('left');
  let offset = $state(0);
  let next = $state<number | null>(null);
  let loading = $state(false);
  let error = $state('');
  let request = 0;
  const count = $derived(side === 'left' ? summary?.leftCount : summary?.rightCount);
  const isCustom = $derived(Boolean(target));
  const revision = $derived([checkoutStore.id, checkoutStore.status?.currentRef, checkoutStore.status?.head,
    checkoutStore.status?.upstream, checkoutStore.action?.branchVersion].join('\0'));

  $effect(() => {
    void revision;
    const initial = initialSide;
    untrack(() => {
      if (!checkoutStore.status) return;
      side = initial;
      void load(0, side, true);
    });
    return () => { request++; };
  });

  async function load(start = 0, direction = side, reset = false, focus = '') {
    if (loading && !reset) return;
    const id = ++request;
    const client = new BranchworkClient(checkoutStore.id);
    loading = true;
    error = '';
    if (reset) summary = null;
    rows = [];
    try {
      const reviewed = summary ?? await client.inspect({
        op: target ? 'unique' : 'tracking', mode: 'summary', ref: target || undefined
      }) as unknown as CompareSummary;
      if (id !== request) return;
      summary = reviewed;
      const page = await client.inspect({
        op: 'unique', mode: 'commits', ref: reviewed.to, from: reviewed.from, side: direction, offset: start
      }) as unknown as CompareCommitPage;
      if (id !== request) return;
      rows = page.rows;
      side = direction;
      offset = start;
      next = page.nextOffset;
    } catch (cause) {
      if (id !== request) return;
      error = cause instanceof Error ? cause.message : String(cause);
      next = null;
    } finally {
      if (id === request) {
        loading = false;
        await tick();
        if (focus && id === request) document.getElementById(error ? 'compare-with' : focus)?.focus();
      }
    }
  }

  function compare() {
    if (loading) return;
    target = ref.trim();
    void load(0, side, true, 'compare-with');
  }
</script>

<Modal title={isCustom ? 'Branch comparison' : side === 'right' ? 'Incoming commits' : 'Outgoing commits'} subtitle={checkoutStore.repositoryLabel} inline focusOnOpen busy={loading} {error}>
  <div class="compare">
    <label>Compare current branch with<input id="compare-with" bind:value={ref} placeholder="Current upstream" readonly={loading}
      onkeydown={(event) => { if (event.key === 'Enter' && !event.isComposing) compare(); }} /></label>
    <Button onclick={compare} disabled={loading}>Review divergence</Button>
  </div>
  {#if summary}
    <div class="sides">
      <button id="left-commits" aria-pressed={side === 'left'} disabled={loading} onclick={() => load(0, 'left', false, 'left-commits')}>
        <span>Only on {summary.fromLabel}</span><strong>{summary.leftCount}</strong>
      </button>
      <button id="right-commits" aria-pressed={side === 'right'} disabled={loading} onclick={() => load(0, 'right', false, 'right-commits')}>
        <span>Only on {summary.toLabel}</span><strong>{summary.rightCount}</strong>
      </button>
    </div>
    <div class="workflow-list">
      {#each rows as row, index (row.id)}
        <button id={index === 0 ? 'first-unique-commit' : undefined} onclick={() => oncommit(row.id)}>
          <code>{row.id.slice(0, 12)}</code><span>{row.subject}</span>
        </button>
      {:else}
        {#if !error}<p class="empty-inline">{loading ? 'Loading commits…' : 'No unique commits.'}</p>{/if}
      {/each}
    </div>
    {#if !error && count && count > summary.pageSize}
      <div class="inline">
        <Button onclick={() => load(Math.max(0, offset - summary!.pageSize), side, false, 'first-unique-commit')} disabled={loading || offset === 0}>Previous</Button>
        <span>{offset + 1}–{offset + rows.length} of {count}</span>
        <Button onclick={() => next !== null && load(next, side, false, 'first-unique-commit')} disabled={loading || next === null}>Next</Button>
      </div>
    {/if}
  {:else if loading}<p role="status">Checking commits…</p>{/if}
  {#snippet footer()}
    <!-- These commands get their own snapshots. Sync must accept focus as its dialog closes during refresh. -->
    <Button onclick={onsettings}>Remotes</Button>
    <Button onclick={onsync}>{isCustom ? 'Sync upstream…' : 'Sync…'}</Button>
  {/snippet}
</Modal>

<style>
  .compare { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
  .compare label { flex: 1 1 200px; min-width: 0; }
  .sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .sides button { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; text-align: left; border-radius: 5px; border: 1px solid var(--color-line); }
  .sides button[aria-pressed=true], button:hover:enabled { background: var(--color-selection); }
  .sides button[aria-pressed=true] { color: var(--color-accent); }
  .workflow-list { grid-template-columns: minmax(0, 1fr); grid-auto-rows: max-content; }
  .workflow-list button { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: baseline; gap: 12px; }
  code { color: var(--color-muted); font-size: 12px; }
  span { overflow-wrap: anywhere; }
</style>
