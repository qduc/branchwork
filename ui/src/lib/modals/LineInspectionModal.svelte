<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  type BlameRow = { id: string; line: number; originalLine: number; author: string; subject: string; text: string };
  type HistoryRow = { id: string; author: string; subject: string };
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let ref = $state('HEAD');
  let path = $state('');
  let start = $state(1);
  let end = $state(40);
  let blame = $state<BlameRow[]>([]);
  let history = $state<HistoryRow[]>([]);
  let truncated = $state(false);
  let loading = $state('');
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { ref = checkoutStore.activeCommit?.id || 'HEAD'; path = checkoutStore.selectedFile; } });
  async function inspect(op: 'blame' | 'line-history') {
    loading = op; error = '';
    try {
      const result = await client.inspect({ op, ref, path, start, end }) as unknown as { rows: BlameRow[] | HistoryRow[]; truncated?: boolean };
      if (op === 'blame') blame = result.rows as BlameRow[];
      else { history = result.rows as HistoryRow[]; truncated = Boolean(result.truncated); }
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = ''; }
  }
</script>
<Modal title="Line inspection" subtitle={`${checkoutStore.status?.repo ?? ''} · ${ref}`} size="xl" bind:open busy={Boolean(loading)} {error}>
  <div class="inline"><label>Exact commit<input bind:value={ref} /></label><label>Path<input bind:value={path} /></label></div>
  <div class="inline"><label>Start line<input type="number" min="1" bind:value={start} /></label><label>End line<input type="number" min="1" bind:value={end} /></label></div>
  <div class="inline"><Button variant="primary" onclick={() => inspect('blame')} disabled={Boolean(loading) || !path}>Show blame</Button><Button onclick={() => inspect('line-history')} disabled={Boolean(loading) || !path}>Show line history</Button></div>
  {#if blame.length}<h3>Blame</h3><pre class="workflow-preview">{#each blame as row}{`${row.line}  ${row.id.slice(0,10)}  ${row.author}  ${row.text}\n`}{/each}</pre>{/if}
  {#if history.length}<h3>History</h3><ul>{#each history as row}<li><code>{row.id.slice(0,12)}</code> {row.subject} · {row.author}</li>{/each}</ul>{#if truncated}<p class="muted">Showing the latest 50 commits that affected this range.</p>{/if}{/if}
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
