<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import { applyTextareaEdit, parseConflictBlocks, resolveConflictBlock } from '../git/conflict-blocks';
  import type { ConflictChoice, ConflictDetails } from '../types/git';

  let { open = $bindable(false), checkoutId, file }: { open?: boolean; checkoutId: string; file: string } = $props();
  const client = $derived(new BranchworkClient(checkoutId));
  let review = $state<ConflictDetails | null>(null);
  let choice = $state<ConflictChoice | ''>('');
  let draft = $state('');
  let blockIndex = $state(0);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let keepMarkers = $state(false);
  const reviewedText = $derived(choice === 'worktree' ? review?.worktree.text ?? '' : draft);
  const blocks = $derived(parseConflictBlocks(reviewedText, review?.markerSize));
  const block = $derived(blocks?.[blockIndex]);
  const markersRemain = $derived((choice === 'edit' || choice === 'worktree') && (blocks === null || blocks.length > 0));
  const labels: Record<ConflictChoice, string> = {
    worktree: 'Stage working copy',
    edit: 'Save and stage edited text',
    ours: 'Use Ours',
    theirs: 'Use Theirs',
    delete: 'Accept file deletion'
  };
  const stageNames = { 1: 'Base', 2: 'Ours', 3: 'Theirs' } as const;

  onMount(() => { void load(); });

  async function load(preserveDraft = false) {
    loading = true;
    error = '';
    review = null;
    keepMarkers = false;
    try {
      const details = await client.getConflict(file);
      review = details;
      if (!preserveDraft) draft = details.worktree.text ?? '';
      blockIndex = 0;
      if (!choice || !details.choices.includes(choice)) choice = details.choices.includes('edit') ? 'edit' : '';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  function chooseBlock(side: 'ours' | 'theirs' | 'both') {
    if (!block || !blocks) return;
    draft = resolveConflictBlock(draft, block, side);
    blockIndex = Math.min(blockIndex, Math.max(0, blocks.length - 2));
    keepMarkers = false;
  }

  async function save() {
    if (!review || !choice || (markersRemain && !keepMarkers)) return;
    saving = true;
    error = '';
    try {
      await client.resolveConflict(review, choice, draft);
      open = false;
      if (checkoutStore.id === checkoutId) await checkoutStore.refresh();
      toasts.notify('Conflict resolution staged.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      saving = false;
    }
  }
</script>

<Modal title="Resolve conflict" subtitle={file} bind:open busy={loading || saving} {error} size="xl">
  {#if loading}
    <p role="status">Loading conflict review…</p>
  {:else if review}
    {#if review.operation === 'rebase'}
      <p class="muted">Ours is the checkout you’re rebasing onto. Theirs is the commit Git is replaying.</p>
    {:else if review.operation === 'revert'}
      <p class="muted">Ours is the current checkout. Theirs is the version before the commit you’re undoing.</p>
    {/if}
    {#each review.sides as side (side.stage)}
      {@const name = side.stage === 2 ? review.sideNames.ours : side.stage === 3 ? review.sideNames.theirs : ''}
      <details>
        <summary>{stageNames[side.stage]}{name ? ` · ${name}` : ''}</summary>
        {#if side.text !== null}<pre class="workflow-preview">{side.text}</pre>
        {:else}<p class="muted">Text preview unavailable.</p>{/if}
      </details>
    {/each}
    {#if review.choices.length}
      <label>
        Resolution
        <select bind:value={choice} disabled={saving} onchange={() => { blockIndex = 0; keepMarkers = false; }}>
          <option value="">Choose a resolution</option>
          {#each review.choices as option}
            <option value={option}>{labels[option]}</option>
          {/each}
        </select>
      </label>
      {#if choice === 'edit'}
        <div class="conflict-layout">
          <label>
            Resolved text
            <textarea value={draft} spellcheck="false" disabled={saving}
              oninput={(event) => { draft = applyTextareaEdit(draft, event.currentTarget.value); blockIndex = 0; keepMarkers = false; }}></textarea>
          </label>
          {#if blocks?.length}
            <aside>
              <h3>Conflict {blockIndex + 1} of {blocks.length}</h3>
              <Button onclick={() => blockIndex--} disabled={saving || blockIndex === 0}>Previous conflict</Button>
              <Button onclick={() => blockIndex++} disabled={saving || blockIndex >= blocks.length - 1}>Next conflict</Button>
              <Button onclick={() => chooseBlock('ours')} disabled={saving}>Keep Ours in conflict</Button>
              <Button onclick={() => chooseBlock('theirs')} disabled={saving}>Keep Theirs in conflict</Button>
              <Button onclick={() => chooseBlock('both')} disabled={saving}>Keep both in conflict</Button>
            </aside>
          {/if}
        </div>
      {:else if choice === 'delete'}
        <p>Git will remove this file from the working copy and stage its deletion.</p>
      {/if}
      {#if markersRemain}
        <label class="checkbox"><input type="checkbox" bind:checked={keepMarkers} disabled={saving} /> Stage with remaining conflict markers</label>
      {/if}
    {:else}
      <p>Resolve this file in your editor, then refresh Branchwork.</p>
    {/if}
  {/if}
  {#if error && !loading}<Button onclick={() => load(true)}>Reload conflict review</Button>{/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={saving}>Cancel</Button>
    <Button variant="primary" onclick={save} disabled={loading || saving || !choice || !review || (markersRemain && !keepMarkers)}>Stage resolution</Button>
  {/snippet}
</Modal>
