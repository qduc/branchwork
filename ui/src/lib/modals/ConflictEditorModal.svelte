<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import DiffViewer from '../views/diff/DiffViewer.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  import { applyTextareaEdit, parseConflictBlocks, resolveConflictBlock } from '../git/conflict-blocks';
  import type { ConflictChoice, ConflictDetails } from '../types/git';

  let { checkoutId, file, onclose }: { checkoutId: string; file: string; onclose: () => void } = $props();
  let open = $state(true);
  const client = $derived(new BranchworkClient(checkoutId));
  let review = $state<ConflictDetails | null>(null);
  let choice = $state<ConflictChoice | ''>('');
  let draft = $state('');
  let blockIndex = $state(0);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let needsReload = $state(false);
  let keepMarkers = $state(false);
  let retainedDraft = $state(false);
  let pair = $state('');
  let comparison = $state<Awaited<ReturnType<BranchworkClient['getConflictDiff']>>>();
  let comparisonError = $state('');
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
  const stages = [1, 2, 3] as const;
  const pairs = [[1, 2], [1, 3], [2, 3]] as const;
  const availablePairs = $derived(pairs.filter(pair => pair.every(stage => review?.sides.some(side => side.stage === stage && side.text !== null))));

  onMount(() => { void load(); });

  $effect(() => {
    const current = review;
    const stages = availablePairs.find(stages => stages.join(',') === pair);
    comparison = undefined;
    comparisonError = '';
    if (!current || !stages) return;
    const controller = new AbortController();
    void client.getConflictDiff(current, stages[0], stages[1], controller.signal).then(value => {
      if (!controller.signal.aborted) comparison = value;
    }).catch(cause => {
      if (!controller.signal.aborted) comparisonError = cause instanceof Error ? cause.message : String(cause);
    });
    return () => controller.abort();
  });

  async function load(preserveDraft = false) {
    loading = true;
    error = '';
    review = null;
    needsReload = false;
    pair = '';
    keepMarkers = false;
    try {
      const details = await client.getConflict(file);
      review = details;
      if (!preserveDraft) draft = details.worktree.text ?? '';
      retainedDraft = preserveDraft && draft !== (details.worktree.text ?? '');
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
    if (!review || !choice || needsReload || saving || (markersRemain && !keepMarkers)) return;
    saving = true;
    error = '';
    try {
      await client.resolveConflict(review, choice, draft);
      onclose();
      if (checkoutStore.id === checkoutId) await checkoutStore.refresh();
      toasts.notify('Conflict resolution staged.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      needsReload = true;
    } finally {
      saving = false;
    }
  }
</script>

<Modal title="Resolve conflict" subtitle={file} bind:open {onclose} busy={saving} {error} size="xl">
  {#if loading}
    <p role="status">Loading conflict review…</p>
  {:else if review}
    {#if review.operation === 'rebase'}
      <p class="muted">Ours is the checkout you’re rebasing onto. Theirs is the commit Git is replaying.</p>
    {:else if review.operation === 'revert'}
      <p class="muted">Ours is the current checkout. Theirs is the version before the commit you’re undoing.</p>
    {/if}
    <details open>
      <summary>Compare file versions</summary>
      {#if availablePairs.length}
        <label>Version view
          <select bind:value={pair}>
            <option value="">Full versions</option>
            {#each availablePairs as [from, to]}
              <option value={`${from},${to}`}>{stageNames[from]} → {stageNames[to]}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if pair}
        {#if comparisonError}<p role="alert">{comparisonError}</p>
        {:else if !comparison}<p role="status">Loading comparison…</p>
        {:else if comparison.abbreviated}
          <p>Showing the start of a large comparison. Select Full versions to read the original text.</p>
          <pre class="workflow-preview">{comparison.text}</pre>
        {:else if comparison.text}
          <DiffViewer patch={comparison.text} readonly />
        {:else}<p>The two versions match.</p>{/if}
      {:else}
        {#each stages as stage}
          {@const side = review.sides.find(side => side.stage === stage)}
          {@const name = stage === 2 ? review.sideNames.ours : stage === 3 ? review.sideNames.theirs : ''}
          <details>
            <summary>{stageNames[stage]}{name ? ` · ${name}` : ''}</summary>
            {#if side && side.text !== null}<pre class="workflow-preview">{side.text}</pre>
            {:else}<p class="muted">{side ? 'Text preview unavailable.' : 'File absent from this version.'}</p>{/if}
          </details>
        {/each}
      {/if}
    </details>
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
        {#if retainedDraft}
          <p role="status">The working copy changed. Your draft is still in the editor.</p>
          <Button onclick={() => { draft = review?.worktree.text ?? ''; blockIndex = 0; keepMarkers = false; retainedDraft = false; }} disabled={saving}>Use current working copy text</Button>
        {/if}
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
    <Button onclick={onclose} disabled={saving}>Cancel</Button>
    <Button variant="primary" onclick={save} disabled={loading || saving || needsReload || !choice || !review || (markersRemain && !keepMarkers)}>Stage resolution</Button>
  {/snippet}
</Modal>
