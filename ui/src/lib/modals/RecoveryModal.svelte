<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { BranchworkClient } from '../api/client';
  import { toasts } from '../stores/toast.svelte';
  type Recovery = { operation: string; conflicts: string[]; recovery: { stamp: string; token: string | null; abort: boolean; continue: boolean; skip: boolean } | null; rebasing?: string; head: string; cherryPickHead?: string };
  let { open = $bindable(false), onconflict }: { open?: boolean; onconflict: (file: string) => void } = $props();
  let operationState = $state<Recovery | null>(null);
  let loading = $state(false);
  let busy = $state('');
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load() {
    loading = true; error = '';
    try { operationState = await client.runAction<Recovery>('state', { scope: 'operation' }); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function recover(decision: 'abort' | 'continue' | 'skip') {
    if (!operationState) return;
    busy = decision; error = '';
    try {
      const result = await client.runAction<{ok: true; paused?: boolean}>('recover', { decision, token: operationState.recovery?.token }, '');
      open = false; await checkoutStore.refresh();
      toasts.notify(`${operationState.operation} ${result.paused ? 'paused on another conflict' : `${decision} completed`}.`, result.paused ? 'warning' : 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = ''; }
  }
</script>

<Modal title="Recover interrupted operation" subtitle={`${checkoutStore.status?.repo ?? ''} · ${operationState?.rebasing ?? checkoutStore.status?.branch ?? ''}`} bind:open busy={loading || Boolean(busy)} {error}>
  <p>{operationState?.operation ? `Git is paused during a ${operationState.operation}.` : 'Checking the operation…'}</p>
  {#if operationState?.conflicts.length}
    <p><strong>{operationState.conflicts.length}</strong> conflicted {operationState.conflicts.length === 1 ? 'file remains' : 'files remain'}:</p>
    <ul class="workflow-list">
      {#each operationState.conflicts as file}
        <li><Button onclick={() => onconflict(file)} disabled={Boolean(busy)}>Resolve <code>{file}</code></Button></li>
      {/each}
    </ul>
    <p class="muted">Resolve and stage each file before continuing.</p>
  {:else}
    <p>The index has no unresolved conflicts. Continue the reviewed operation when ready.</p>
  {/if}
  {#snippet footer()}
    <Button variant="danger" onclick={() => recover('abort')} disabled={!operationState?.recovery?.abort || Boolean(busy)}>Abort</Button>
    <Button onclick={() => recover('skip')} disabled={!operationState?.recovery?.skip || Boolean(busy)}>Skip commit</Button>
    <Button variant="primary" onclick={() => recover('continue')} disabled={!operationState?.recovery?.continue || !operationState?.recovery?.token || Boolean(busy)}>Continue</Button>
  {/snippet}
</Modal>
