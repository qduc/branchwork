<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import Verdict from '../components/ui/Verdict.svelte'; import { plural } from '../text'; import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { AutosquashPlan } from '../types/git';
  let { open = $bindable(false), target = '' }: { open?: boolean; target?: string } = $props();
  let ref = $state('HEAD'); let plan = $state<AutosquashPlan | null>(null); let query = $state(''); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  let reviewedRef = $state(''); let reviewedCheckout = $state('');
  const ready = $derived(!!plan?.eligible && ref === reviewedRef && checkoutStore.id === reviewedCheckout);
  const shown = $derived((plan?.rows ?? []).filter(row =>
    `${row.subject} ${row.id} ${row.action}`.toLowerCase().includes(query.trim().toLowerCase())));
  const filtered = $derived(shown.length !== (plan?.rows?.length ?? 0));
  $effect(() => { if (open) untrack(() => { ref = target || checkoutStore.activeCommit?.id || checkoutStore.status?.head || ''; if (ref) void review(); }); });
  async function review() { query = ''; loading = true; error = ''; plan = null; const requestedRef = ref; const checkout = checkoutStore.id; try { plan = await client.rewrite<AutosquashPlan>({ op: 'autosquash', ref: requestedRef }); reviewedRef = requestedRef; reviewedCheckout = checkout; } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  async function apply() {
    if (busy || filtered || !ready || !plan?.eligible || !plan.head || !plan.branch || !plan.token) return;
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
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      plan = null;
      await checkoutStore.refreshAfterOperation(checkout);
    }
    finally { busy = false; }
  }
</script>
<Modal title="Review autosquash" subtitle={checkoutStore.repositoryLabel} size="lg" bind:open busy={loading || busy} {error}>
  <div class="field-row">
    <label>Starting commit<input bind:value={ref} disabled={busy || loading} onkeydown={(event) => { if (event.key === 'Enter' && ref) void review(); }} /></label>
    <Button onclick={review} disabled={busy || loading || !ref}>Review range</Button>
  </div>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if plan?.eligible && ready}
    {@const folded = (plan.rows ?? []).filter(row => row.action !== 'pick').length}
    <Verdict tone="info">Folds {plural(folded, 'commit')} into their targets on {plan.branch?.replace(/^refs\/heads\//, '')}
      {#snippet detail()}The old tip is saved in History backups.{/snippet}
    </Verdict>
    {#if (plan.rows?.length ?? 0) > 8}<SearchInput bind:value={query} label="Find commits in this plan" />{/if}
    {#if filtered}
      <div class="inline"><span role="status">Showing {shown.length} of {plan.rows?.length}. Review all commits before applying.</span><Button onclick={() => query = ''}>Show all commits</Button></div>
    {/if}
    <ol class="plan-list">{#each shown as row}<li><strong>{({pick:'Keep commit',fixup:'Fold fixup',squash:'Squash',amend:'Fold and amend message'} as Record<string,string>)[row.action] || row.action}</strong> <code>{row.id.slice(0,10)}</code> {row.subject}{#if row.target}<small>Into {row.target.slice(0,10)}</small>{/if}</li>{/each}</ol>
  {:else if plan && ref === reviewedRef}<Verdict tone="warn">{plan.reason}</Verdict>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={apply} variant="primary" disabled={busy || loading || !ready || filtered}>Apply autosquash</Button>{/snippet}
</Modal>

<style>
  .plan-list li { overflow-wrap: anywhere; }
</style>
