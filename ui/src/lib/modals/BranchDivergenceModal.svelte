<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { CompareCommitPage, CompareSummary } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let ref = $state('');
  let summary = $state<CompareSummary | null>(null);
  let rows = $state<CompareCommitPage['rows']>([]);
  let side = $state<'left' | 'right'>('left');
  let offset = $state(0);
  let next = $state<number | null>(null);
  let loading = $state(false);
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { ref = checkoutStore.activeCommit?.id || 'HEAD'; void load(); } });
  async function load(start = 0, direction = side) {
    loading = true; error = ''; side = direction;
    try {
      summary ??= await client.inspect({ op: 'unique', mode: 'summary', ref }) as unknown as CompareSummary;
      const page = await client.inspect({ op: 'unique', mode: 'commits', ref: summary!.to, from: summary!.from, side, offset: start }) as unknown as CompareCommitPage;
      rows = page.rows; offset = start; next = page.nextOffset;
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function reload() { summary = null; rows = []; await load(0, 'left'); }
</script>
<Modal title="Branch divergence" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={loading} {error}>
  <label>Compare current branch with<input bind:value={ref} /></label><Button onclick={reload} disabled={loading}>Review divergence</Button>
  {#if summary}
    <p><strong>{summary.leftCount}</strong> only on {summary.fromLabel}; <strong>{summary.rightCount}</strong> only on {summary.toLabel}.</p>
    <div class="inline"><Button onclick={() => load(0, 'left')} disabled={loading}>Only on {summary.fromLabel} ({summary.leftCount})</Button><Button onclick={() => load(0, 'right')} disabled={loading}>Only on {summary.toLabel} ({summary.rightCount})</Button></div>
    <ol>{#each rows as row}<li><code>{row.id.slice(0,12)}</code> {row.subject}</li>{:else}<li>No unique commits.</li>{/each}</ol>
    <div class="inline"><Button onclick={() => load(Math.max(0, offset - summary!.pageSize))} disabled={loading || offset === 0}>Previous</Button><Button onclick={() => load(next!)} disabled={loading || next === null}>Next</Button></div>
  {/if}
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
