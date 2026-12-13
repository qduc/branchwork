<script lang="ts">
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { BranchworkClient } from '../../api/client';
  import { toasts } from '../../stores/toast.svelte';
  import { plural } from '../../text';
  import Button from '../../components/ui/Button.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Verdict from '../../components/ui/Verdict.svelte';

  /**
   * The interrupted operation is the view itself: conflicts and the way forward are
   * visible without a dialog. Continue runs directly; Skip and Abort can drop edits,
   * so each keeps a confirmation (docs/dialog-design.md).
   */
  type Decision = 'abort' | 'continue' | 'skip';
  type Recovery = {
    operation: string;
    conflicts: string[];
    recovery: ({ token: string | null } & Record<Decision, boolean>) | null;
    rebasing: string | null;
  };
  const confirmations = {
    abort: { title: 'Abort', verdict: 'Returns to the state before it started', detail: 'Conflict resolutions are discarded.' },
    skip: { title: 'Skip commit', verdict: 'Drops the commit Git stopped on', detail: 'Edits made for that commit are discarded.' },
  };
  let { onaction }: { onaction: (action: string) => void } = $props();
  let current = $state<Recovery>();
  let loading = $state(true);
  let busy = $state(false);
  let error = $state('');
  let paused = $state(false);
  let confirming = $state<'abort' | 'skip'>();
  let request = 0;

  $effect(() => {
    // Reload whenever the checkout or its operation state changes.
    void checkoutStore.action;
    void load(checkoutStore.id);
  });

  async function load(checkout: string) {
    const generation = ++request;
    loading = true;
    error = '';
    try {
      const result = await new BranchworkClient(checkout).runAction<Recovery>('state', { scope: 'operation' });
      if (generation === request) current = result;
    } catch (cause) {
      if (generation === request) { current = undefined; error = cause instanceof Error ? cause.message : String(cause); }
    } finally {
      if (generation === request) loading = false;
    }
  }

  async function recover(decision: Decision) {
    const token = current?.recovery?.token;
    if (busy || !current?.recovery?.[decision] || !token) return;
    const { operation } = current;
    const checkout = checkoutStore.id;
    busy = true;
    error = '';
    try {
      const result = await new BranchworkClient(checkout).runAction<{ ok: true; paused?: boolean }>('recover', { decision, token }, '');
      confirming = undefined;
      paused = !!result.paused;
      if (!result.paused) toasts.notify(`${operation[0].toUpperCase() + operation.slice(1)} ${decision === 'abort' ? 'aborted' : decision === 'skip' ? 'skipped the current commit' : 'continued'}.`, 'success');
      await checkoutStore.refreshAfterOperation(checkout, true);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      confirming = undefined;
    } finally { busy = false; }
  }
</script>

<section class="recovery-panel" aria-label="Interrupted operation">
  {#if loading && !current}
    <Verdict tone="busy">Checking the operation…</Verdict>
  {:else if error && !current}
    <Verdict tone="danger">{error}</Verdict>
    <div class="recovery-actions"><Button onclick={() => load(checkoutStore.id)}>Check again</Button></div>
  {:else if current?.operation}
    {@const conflicts = current.conflicts}
    {@const recovery = current.recovery}
    <header>
      <h2>{current.operation[0].toUpperCase() + current.operation.slice(1)} paused</h2>
      <p>{checkoutStore.status?.repo} · {current.rebasing ?? checkoutStore.status?.branch}</p>
    </header>
    {#if error}<div class="modal-error" role="alert">{error}</div>{/if}
    {#if conflicts.length}
      <Verdict tone="warn">{paused ? 'Git stopped on another conflict. ' : ''}Resolve {plural(conflicts.length, 'file')} to continue</Verdict>
      <ul class="confirm-list" aria-label="Conflicted files">
        {#each conflicts as file (file)}
          <li><code>{file}</code><Button size="sm" variant="ghost" onclick={() => onaction(`conflict:${file}`)}>Resolve…</Button></li>
        {/each}
      </ul>
    {:else if recovery}
      <Verdict tone="ok">All conflicts are resolved</Verdict>
    {:else}
      <Verdict tone="info" note="Finish it with Git, then refresh Branchwork.">Branchwork can't continue this operation</Verdict>
    {/if}
    {#if recovery?.token}
      <div class="recovery-actions">
        <Button variant="ghost" onclick={() => confirming = 'abort'} disabled={busy || !recovery.abort}>Abort…</Button>
        {#if recovery.skip}<Button variant="ghost" onclick={() => confirming = 'skip'} disabled={busy}>Skip commit…</Button>{/if}
        <Button variant="primary" onclick={() => recover('continue')} disabled={busy || !recovery.continue}>{busy ? 'Working…' : 'Continue'}</Button>
      </div>
    {/if}
  {:else}
    <Verdict tone="ok">No Git operation is in progress</Verdict>
  {/if}
</section>

{#if confirming}
  {@const choice = confirmations[confirming]}
  {@const decision = confirming}
  <Modal title={`${choice.title} ${current?.operation ?? ''}`} size="sm" bind:open={() => true, next => { if (!next) confirming = undefined; }} {busy}>
    <Verdict tone="danger" note={choice.detail}>{choice.verdict}</Verdict>
    {#snippet footer()}
      <Button onclick={() => confirming = undefined} disabled={busy}>Cancel</Button>
      <Button variant="danger" onclick={() => recover(decision)} disabled={busy}>{choice.title}</Button>
    {/snippet}
  </Modal>
{/if}

<style>
  .recovery-panel { width: min(640px, 100%); margin: 0 auto; padding: 32px 24px; display: grid; gap: 16px; align-content: start; }
  header h2 { font-size: 15px; font-weight: 600; }
  header p { margin-top: 2px; color: var(--color-muted); font-size: 12px; }
  .confirm-list li { justify-content: space-between; }
  .recovery-actions { display: flex; justify-content: flex-end; gap: 8px; }
</style>
