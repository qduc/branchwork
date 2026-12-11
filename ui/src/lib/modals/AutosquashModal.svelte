<script lang="ts">
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { AutosquashPlan } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let ref = $state('HEAD'); let plan = $state<AutosquashPlan | null>(null); let query = $state(''); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { ref = checkoutStore.activeCommit?.id || 'HEAD'; void review(); } });
  async function review() { loading = true; error = ''; try { plan = await client.rewrite<AutosquashPlan>({ op: 'autosquash', ref }); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  async function apply() {
    if (!plan?.eligible || !plan.head || !plan.branch || !plan.token) return; busy = true; error = '';
    try { const result = await client.rewrite<{paused:boolean}>({ op: 'autosquash', ref, head: plan.head, branch: plan.branch, token: plan.token }, ''); open = false; await checkoutStore.refresh(); toasts.notify(result.paused ? 'Autosquash paused on a conflict.' : 'Autosquash complete. Previous tip saved in History backups.', result.paused ? 'warning' : 'success'); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Review autosquash" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={loading || busy} {error}>
  <label>Starting commit<input bind:value={ref} /></label><Button onclick={review} disabled={loading}>Review range</Button>
  {#if plan?.eligible}<p>Git folds marked commits into matching targets and saves the previous branch tip.</p><SearchInput bind:value={query} label="Find commits in this plan" /><ol>{#each (plan.rows ?? []).filter(row => `${row.subject} ${row.id} ${row.action}`.toLowerCase().includes(query.toLowerCase())) as row}<li><strong>{({pick:'Keep commit',fixup:'Fold fixup',squash:'Squash',amend:'Fold and amend message'} as Record<string,string>)[row.action] || row.action}</strong> <code>{row.id.slice(0,10)}</code> {row.subject}{#if row.target}<small>Into {row.target.slice(0,10)}</small>{/if}</li>{/each}</ol>{:else if plan}<p>{plan.reason}</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Close</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !plan?.eligible}>Apply autosquash</Button>{/snippet}
</Modal>
