<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { ResetPlan } from '../types/git';
  let { open = $bindable(false), target = '' }: { open?: boolean; target?: string } = $props();
  let ref = $state(''); let mode = $state('keep'); let plan = $state<ResetPlan | null>(null); let loading = $state(false); let busy = $state(false); let error = $state(''); const client = $derived(new BranchworkClient(checkoutStore.id));
  let reviewedRef = $state(''); let reviewedCheckout = $state(''); let reviewedMode = $state('');
  const ready = $derived(!!plan && ref === reviewedRef && checkoutStore.id === reviewedCheckout && mode === reviewedMode);
  $effect(() => { if (open) untrack(() => { ref = target || checkoutStore.activeCommit?.id || 'HEAD'; void review(); }); });
  const descriptions: Record<string,string> = { soft: 'Move HEAD only. Keep staging and working files exactly as they are.', mixed: 'Move HEAD and reset staging. The staging area must already be clean.', keep: 'Move HEAD and reset staging. Stop before overwriting overlapping local edits.', hard: 'Replace tracked files after saving existing tracked edits in Stashes.' };
  async function review() { loading = true; error = ''; plan = null; const requested = { mode, ref }; const checkout = checkoutStore.id; try { plan = await client.reset(requested); reviewedRef = requested.ref; reviewedCheckout = checkout; reviewedMode = requested.mode; } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  async function reset() {
    if (!plan || !ready) return;
    const checkout = reviewedCheckout;
    const actionClient = new BranchworkClient(checkout);
    const refreshHistory = Boolean(checkoutStore.history);
    busy = true;
    error = '';
    try {
      const result = await actionClient.reset({ mode, ref, token: plan.token }, '');
      if (checkoutStore.id === checkout) open = false;
      await checkoutStore.refreshAfterOperation(checkout, refreshHistory);
      if (checkoutStore.id !== checkout) return;
      toasts.notify(`Reset complete.${result.backedUp ? ' Previous tip saved in History backups.' : ''}${result.stashed ? ' Local edits saved in Stashes.' : ''}`, 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); plan = null; }
    finally { busy = false; }
  }
</script>
<Modal title="Reset to revision" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={busy || loading} {error}>
  <label>Target revision<input bind:value={ref} disabled={busy || loading} /></label><label>Reset mode<select value={mode} disabled={busy || loading} onchange={(event) => { mode = event.currentTarget.value; void review(); }}><option value="soft">Soft</option><option value="mixed">Mixed</option><option value="keep">Keep</option><option value="hard">Hard</option></select></label><p>{descriptions[mode]}</p><Button onclick={review} disabled={loading || busy}>Review current checkout</Button>
  {#if plan && ready}<p>Reset <strong>{plan.branch.replace(/^refs\/heads\//, '') || 'Detached HEAD'}</strong> from <code>{plan.head.slice(0, 12)}</code> to <code>{plan.target.slice(0, 12)}</code>.</p><p><strong>{plan.count}</strong> paths differ. Before reset: {plan.staged} staged and {plan.unstaged} unstaged tracked changes.{#if mode === 'soft'} After reset: {plan.stagedAfter} staged.{/if}</p><details open={plan.count > 0}><summary>Paths that differ ({plan.count})</summary><ul>{#each plan.changed as path}<li><code>{path}</code></li>{/each}{#if plan.count > plan.changed.length}<li>{plan.count - plan.changed.length} more paths</li>{/if}</ul></details><details><summary>Local tracked changes ({plan.localCount})</summary><ul>{#each plan.local as path}<li><code>{path}</code></li>{/each}</ul></details><p class="muted">A moved tip is saved in History backups.</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button onclick={reset} variant="danger" disabled={busy || loading || !ready}>{mode === 'hard' ? 'Save edits and reset' : 'Reset checkout'}</Button>{/snippet}
</Modal>
