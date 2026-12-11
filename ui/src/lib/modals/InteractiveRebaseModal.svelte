<script lang="ts">
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { RewriteInfo } from '../types/git';
  type Row = { id: string; subject: string; action: string; message?: string };
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let ref = $state('HEAD'); let plan = $state<RewriteInfo | null>(null); let rows = $state<Row[]>([]); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { ref = checkoutStore.activeCommit?.id || 'HEAD'; void review(); } });
  async function review() { loading = true; error = ''; rows = []; try { plan = await client.rewrite<RewriteInfo>({ op: 'sequence', ref }); rows = (plan.rows ?? []).map(row => ({...row, message: row.subject})); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  function move(index: number, step: number) { const next = index + step; if (next < 0 || next >= rows.length) return; [rows[index], rows[next]] = [rows[next], rows[index]]; rows = [...rows]; }
  async function apply() {
    if (!plan?.eligible || !plan.head || !plan.branch || !rows.length) return; busy = true; error = '';
    try {
      const body = rows.map(row => `${row.action} ${row.id}${row.action === 'reword' ? ` ${encodeURIComponent(row.message ?? '')}` : ''}`).join('\n');
      const result = await client.rewrite<{paused:boolean}>({ op: 'sequence', ref: plan.rows?.[0]?.id || ref, head: plan.head, branch: plan.branch }, body);
      open = false; await checkoutStore.refresh(); toasts.notify(result.paused ? 'Rebase paused on a conflict.' : 'Interactive rebase complete. Previous tip saved in History backups.', result.paused ? 'warning' : 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Plan interactive rebase" subtitle={checkoutStore.status?.repo} size="xl" bind:open busy={busy || loading} {error}>
  <label>Starting commit<input bind:value={ref} /></label><Button onclick={review} disabled={loading}>Review range</Button>
  {#if plan?.eligible}<p>Commits are replayed oldest first. Reordering, folding or editing commits rewrites this branch; the previous tip is saved in History backups.</p><ol>{#each rows as row, index}<li><div class="inline"><code>{row.id.slice(0,10)}</code> <strong>{row.subject}</strong></div><label>Action<select bind:value={row.action}><option value="pick">Pick</option><option value="reword">Reword</option><option value="squash">Squash</option><option value="fixup">Fixup</option><option value="drop">Drop</option></select></label>{#if row.action === 'reword'}<textarea bind:value={row.message} rows="3"></textarea>{/if}<div class="inline"><Button onclick={() => move(index,-1)} disabled={index === 0}>Up</Button><Button onclick={() => move(index,1)} disabled={index === rows.length - 1}>Down</Button></div></li>{/each}</ol>{:else if plan}<p>{plan.reason}</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !plan?.eligible || !rows.length}>Apply rebase</Button>{/snippet}
</Modal>
