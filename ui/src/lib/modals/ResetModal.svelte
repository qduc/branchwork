<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import Verdict from '../components/ui/Verdict.svelte'; import { plural } from '../text';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { ResetPlan } from '../types/git';
  let { open = $bindable(false), target = '' }: { open?: boolean; target?: string } = $props();
  let ref = $state(''); let mode = $state('keep'); let plan = $state<ResetPlan | null>(null); let loading = $state(false); let busy = $state(false); let error = $state(''); const client = $derived(new BranchworkClient(checkoutStore.id));
  let reviewedRef = $state(''); let reviewedCheckout = $state(''); let reviewedMode = $state('');
  const ready = $derived(!!plan && ref === reviewedRef && checkoutStore.id === reviewedCheckout && mode === reviewedMode);
  $effect(() => { if (open) untrack(() => { ref = target || checkoutStore.activeCommit?.id || 'HEAD'; void review(); }); });
  const descriptions: Record<string,string> = { soft: 'Move HEAD only. Keep staging and working files exactly as they are.', mixed: 'Move HEAD and reset staging. The staging area must already be clean.', keep: 'Requires a clean staging area. Stops before overwriting overlapping local edits.', hard: 'Replace tracked files after saving existing tracked edits in Stashes.' };
  let revision: HTMLInputElement;
  let modeSelect: HTMLSelectElement;
  const retryId = $props.id();
  async function review() {
    if (loading || busy) return;
    const requested = { mode, ref };
    const checkout = checkoutStore.id;
    const focusMode = !!modeSelect && document.activeElement === modeSelect;
    loading = true;
    error = '';
    plan = null;
    try {
      plan = await client.reset(requested);
      reviewedRef = requested.ref;
      reviewedCheckout = checkout;
      reviewedMode = requested.mode;
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
    await tick();
    if (open && checkoutStore.id === checkout) (focusMode ? modeSelect : revision)?.focus();
  }
  async function reset() {
    if (!plan || !ready || busy || loading) return;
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
    await tick();
    if (open && error) document.getElementById(retryId)?.focus();
  }
</script>
<Modal title="Reset to revision" subtitle={checkoutStore.repositoryLabel} size={plan && ready ? 'lg' : 'md'} bind:open busy={busy || loading} {error}>
  <div class="field-row">
    <label>Target revision<input bind:this={revision} bind:value={ref} disabled={busy || loading} onkeydown={(event) => { if (event.key === 'Enter' && ref.trim()) void review(); }} /></label>
    <div class="field-group">
      <label>Reset mode<select bind:this={modeSelect} value={mode} disabled={busy || loading} onchange={(event) => { mode = event.currentTarget.value; void review(); }}><option value="soft">Soft</option><option value="mixed">Mixed</option><option value="keep">Keep</option><option value="hard">Hard</option></select></label>
      <p class="hint">{descriptions[mode]}</p>
    </div>
  </div>
  {#if loading}<Verdict tone="busy">Reviewing…</Verdict>
  {:else if plan && !ready}<Verdict tone="warn">Review the new target before resetting.</Verdict>
  {:else if plan}
    <Verdict tone={mode === 'hard' ? 'danger' : 'warn'}>{plan.target === plan.head ? 'Keeps' : 'Moves'} {plan.branch.replace(/^refs\/heads\//, '') || 'Detached HEAD'} {#if plan.target !== plan.head}from <code>{plan.head.slice(0, 7)}</code> to{:else}at{/if} <code>{plan.target.slice(0, 7)}</code>
      {#snippet detail()}{plural(plan?.count ?? 0, 'path')} differ{plan?.count === 1 ? 's' : ''}. {plan?.target === plan?.head ? 'The tip stays in place. No history backup is created.' : 'The old tip is saved in History backups.'}{/snippet}
    </Verdict>
    <details open={plan.count > 0}><summary>Paths that differ ({plan.count})</summary><ul>{#each plan.changed as path}<li><code>{path}</code></li>{/each}{#if plan.count > plan.changed.length}<li>{plan.count - plan.changed.length} more paths</li>{/if}</ul></details>
    <details open={mode === 'hard' && plan.localCount > 0}><summary>Local tracked changes ({plan.localCount}){#if mode === 'soft'} · {plan.stagedAfter} staged after reset{/if}</summary><ul>{#each plan.local as path}<li><code>{path}</code></li>{/each}{#if plan.localCount > plan.local.length}<li>{plan.localCount - plan.local.length} more paths</li>{/if}</ul></details>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Cancel</Button>
    {#if !ready && !loading}<Button id={retryId} variant="primary" onclick={review} disabled={busy || !ref.trim()}>Review again</Button>{/if}
    <Button onclick={reset} variant="danger" disabled={busy || loading || !ready}>{mode === 'hard' && plan?.localCount ? 'Save edits and reset' : 'Reset checkout'}</Button>
  {/snippet}
</Modal>

<style>
  details { overflow-wrap: anywhere; }
  details ul { padding-left: 20px; }
</style>
