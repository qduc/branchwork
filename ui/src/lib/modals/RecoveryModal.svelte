<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { BranchworkClient } from '../api/client';
  import { toasts } from '../stores/toast.svelte';

  type Decision = 'abort' | 'continue' | 'skip';
  type Recovery = {
    operation: string;
    conflicts: string[];
    recovery: ({ token: string | null } & Record<Decision, boolean>) | null;
    rebasing: string | null;
  };
  const decisions = {
    abort: { label: 'Abort', detail: 'Return to the state before the operation started. Git can discard conflict resolution edits.' },
    skip: { label: 'Skip commit', detail: 'Continue without the commit Git stopped on. Git can discard edits for that commit.' },
    continue: { label: 'Continue', detail: 'Continue using the resolutions saved in the index.' }
  };
  let { checkout, onclose, onconflict }: { checkout: string; onclose: () => void; onconflict: (file: string) => void } = $props();
  const client = $derived(new BranchworkClient(checkout));
  let open = $state(true);
  let operationState = $state<Recovery>();
  let decision = $state<Decision>();
  let loading = $state(true);
  let busy = $state(false);
  let error = $state('');
  let paused = $state(false);

  onMount(() => { void load(); });

  async function load() {
    loading = true;
    error = '';
    operationState = undefined;
    decision = undefined;
    try { operationState = await client.runAction<Recovery>('state', { scope: 'operation' }); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }

  async function recover() {
    if (busy || !decision || !operationState?.recovery?.[decision] || !operationState.recovery.token) return;
    const { operation, recovery: { token } } = operationState;
    busy = true;
    error = '';
    try {
      const result = await client.runAction<{ ok: true; paused?: boolean }>('recover', { decision, token }, '');
      if (checkoutStore.id === checkout) {
        await checkoutStore.refresh();
        if (checkoutStore.id === checkout) await checkoutStore.loadHistory();
      }
      if (result.paused) {
        paused = true;
        await load();
      } else {
        onclose();
        toasts.notify(`${operation} ${decision === 'abort' ? 'aborted' : decision === 'skip' ? 'skipped the current commit' : 'continued'}.`, 'success');
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      operationState = undefined;
      decision = undefined;
    } finally { busy = false; }
  }
</script>

<Modal title="Recover interrupted operation" subtitle={`${checkoutStore.status?.repo ?? ''} · ${operationState?.rebasing ?? checkoutStore.status?.branch ?? ''}`}
  bind:open {onclose} {busy} {error}>
  {#if loading}
    <p role="status">Checking the operation…</p>
  {:else if operationState?.operation}
    {#if paused}<p role="status">Git paused on another conflict.</p>{/if}
    <p>Git is paused during {operationState.operation}.</p>
    {#if decision}
      <p>{decisions[decision].detail}</p>
    {:else if operationState.conflicts.length}
      <p>{operationState.conflicts.length} conflicted {operationState.conflicts.length === 1 ? 'file remains' : 'files remain'}.</p>
      <ul class="workflow-list">
        {#each operationState.conflicts as file (file)}
          <li><Button onclick={() => onconflict(file)}>Resolve <code>{file}</code></Button></li>
        {/each}
      </ul>
      <p class="muted">Resolve each file before continuing.</p>
    {:else if operationState.recovery}
      <p>The index has no unresolved conflicts.</p>
    {:else}
      <p>Use Git to finish this operation, then refresh Branchwork.</p>
    {/if}
  {:else if operationState}
    <p>No Git operation is in progress.</p>
  {/if}
  {#if error && !loading}<Button onclick={load} disabled={busy}>Reload operation review</Button>{/if}
  {#snippet footer()}
    {#if decision}
      <Button onclick={() => decision = undefined} disabled={busy}>Back</Button>
      <Button variant={decision === 'continue' ? 'primary' : 'danger'} onclick={recover} disabled={busy}>{decisions[decision].label}</Button>
    {:else}
      <Button onclick={onclose} disabled={busy}>Close</Button>
      {#if operationState?.recovery?.token}
        <Button variant="danger" onclick={() => decision = 'abort'} disabled={!operationState.recovery.abort}>Abort</Button>
        {#if operationState.recovery.skip}<Button onclick={() => decision = 'skip'}>Skip commit</Button>{/if}
        <Button variant="primary" onclick={() => decision = 'continue'} disabled={!operationState.recovery.continue}>Continue</Button>
      {/if}
    {/if}
  {/snippet}
</Modal>
