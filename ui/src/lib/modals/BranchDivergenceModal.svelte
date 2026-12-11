<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { CompareCommitPage, CompareSummary } from '../types/git';

  let { open = $bindable(false), initialSide = 'left', oncommit, onsync, onsettings }: {
    open?: boolean;
    initialSide?: 'left' | 'right';
    oncommit: (id: string) => void;
    onsync: () => void;
    onsettings: () => void;
  } = $props();
  let client: BranchworkClient;
  let ref = $state('');
  let summary = $state<CompareSummary | null>(null);
  let rows = $state<CompareCommitPage['rows']>([]);
  let side = $state<'left' | 'right'>('left');
  let offset = $state(0);
  let next = $state<number | null>(null);
  let loading = $state(false);
  let error = $state('');

  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    side = initialSide;
    void load();
  });

  async function load(start = 0, direction = side, reset = false) {
    if (loading) return;
    loading = true;
    error = '';
    if (reset) summary = null;
    rows = [];
    try {
      const target = ref.trim();
      const reviewed = summary ?? await client.inspect({
        op: target ? 'unique' : 'tracking', mode: 'summary', ref: target || undefined
      }) as unknown as CompareSummary;
      summary = reviewed;
      const page = await client.inspect({
        op: 'unique', mode: 'commits', ref: reviewed.to, from: reviewed.from, side: direction, offset: start
      }) as unknown as CompareCommitPage;
      rows = page.rows;
      side = direction;
      offset = start;
      next = page.nextOffset;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      next = null;
    } finally {
      loading = false;
    }
  }
</script>

<Modal title="Branch divergence" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={loading} {error}>
  <label>Compare current branch with<input bind:value={ref} placeholder="Current upstream" disabled={loading} /></label>
  <Button onclick={() => load(0, side, true)} disabled={loading}>Review divergence</Button>
  {#if summary}
    <p><strong>{summary.leftCount}</strong> only on {summary.fromLabel}. <strong>{summary.rightCount}</strong> only on {summary.toLabel}.</p>
    <div class="inline">
      <Button onclick={() => load(0, 'left')} disabled={loading} variant={side === 'left' ? 'primary' : 'secondary'}>Only on {summary.fromLabel} ({summary.leftCount})</Button>
      <Button onclick={() => load(0, 'right')} disabled={loading} variant={side === 'right' ? 'primary' : 'secondary'}>Only on {summary.toLabel} ({summary.rightCount})</Button>
    </div>
    <div class="workflow-list">
      {#each rows as row (row.id)}
        <button onclick={() => { open = false; oncommit(row.id); }}><code>{row.id.slice(0, 12)}</code> {row.subject}</button>
      {:else}
        <p class="empty-inline">{loading ? 'Loading commits…' : 'No unique commits.'}</p>
      {/each}
    </div>
    <div class="inline">
      <Button onclick={() => load(Math.max(0, offset - summary!.pageSize))} disabled={loading || offset === 0}>Previous</Button>
      <Button onclick={() => next !== null && load(next)} disabled={loading || next === null}>Next</Button>
    </div>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false}>Close</Button>
    <Button onclick={onsettings} disabled={loading}>Remotes</Button>
    <Button onclick={onsync} disabled={loading}>Sync…</Button>
  {/snippet}
</Modal>
