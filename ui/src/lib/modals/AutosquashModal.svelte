<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { AutosquashPlan } from '../types/git';
  let { open = $bindable(false), target = '' }: { open?: boolean; target?: string } = $props();
  let ref = $state('HEAD'); let plan = $state<AutosquashPlan | null>(null); let query = $state(''); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  let reviewedRef = $state(''); let reviewedCheckout = $state('');
  const ready = $derived(!!plan?.eligible && ref === reviewedRef && checkoutStore.id === reviewedCheckout);
  $effect(() => { if (open) untrack(() => { ref = target || checkoutStore.activeCommit?.id || checkoutStore.status?.head || ''; if (ref) void review(); }); });
  async function review() { loading = true; error = ''; plan = null; const requestedRef = ref; const checkout = checkoutStore.id; try { plan = await client.rewrite<AutosquashPlan>({ op: 'autosquash', ref: requestedRef }); reviewedRef = requestedRef; reviewedCheckout = checkout; } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  async function apply() {
    if (!ready || !plan?.eligible || !plan.head || !plan.branch || !plan.token) return;
    const checkout = reviewedCheckout;
    const actionClient = new BranchworkClient(checkout);
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      const result = await actionClient.rewrite<{paused:boolean}>({ op: 'autosquash', ref, head: plan.head, branch: plan.branch, token: plan.token }, '');
      if (checkoutStore.id === checkout) open = false;
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (checkoutStore.id !== checkout) return;
      toasts.notify(result.paused ? 'Autosquash paused on a conflict.' : 'Autosquash complete. Previous tip saved in History backups.', result.paused ? 'warning' : 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Review autosquash" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={loading || busy} {error}>
  <label>Starting commit<input bind:value={ref} disabled={busy || loading} /></label><Button onclick={review} disabled={busy || loading || !ref}>Review range</Button>
  {#if plan?.eligible && ready}<p>Git folds marked commits into matching targets and saves the previous branch tip.</p><SearchInput bind:value={query} label="Find commits in this plan" /><ol>{#each (plan.rows ?? []).filter(row => `${row.subject} ${row.id} ${row.action}`.toLowerCase().includes(query.toLowerCase())) as row}<li><strong>{({pick:'Keep commit',fixup:'Fold fixup',squash:'Squash',amend:'Fold and amend message'} as Record<string,string>)[row.action] || row.action}</strong> <code>{row.id.slice(0,10)}</code> {row.subject}{#if row.target}<small>Into {row.target.slice(0,10)}</small>{/if}</li>{/each}</ol>{:else if plan && ref === reviewedRef}<p>{plan.reason}</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Close</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !ready}>Apply autosquash</Button>{/snippet}
</Modal>
