<script module lang="ts">
  // Reopening a tab while Git writes must not start another editable review.
  // Hand the result to the latest tab, including when the checkout remounts.
  type Finish = (checkout: string) => void;
  const pending = new Map<string, { finish: Finish; fail: (reason: string, notify: () => void) => Promise<void> }>();
</script>

<script lang="ts">
  import { onMount, tick } from 'svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import DiffViewer from './DiffViewer.svelte';
  import { BranchworkClient } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { reviewCheckout } from './reviewCheckout';
  import { forgetConflictDraft, hasConflictDraft, restoreConflictDraft, saveConflictDraft } from '../../stores/conflictDrafts';
  import { toasts } from '../../stores/toast.svelte';
  import { applyTextareaEdit, parseConflictBlocks, resolveConflictBlock } from '../../git/conflict-blocks';
  import type { ConflictChoice, ConflictDetails } from '../../types/git';

  /** `onclose` closes this tab once the resolution is staged. */
  let { checkoutId, file, onclose }: { checkoutId: string; file: string; onclose: Finish } = $props();
  const client = $derived(new BranchworkClient(checkoutId));
  const target = $derived(JSON.stringify([checkoutId, file]));
  let review = $state<ConflictDetails | null>(null);
  let choice = $state<ConflictChoice | ''>('');
  let draft = $state('');
  let blockIndex = $state(0);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let needsReload = $state(false);
  let keepMarkers = $state(false);
  let discardDraft = $state(false);
  let draftToken = $state('');
  let restored = $state(false);
  const changedOutside = $derived(!!review && draftToken !== review.token);
  let closed = false;
  let editor = $state<HTMLTextAreaElement>();
  const retryId = $props.id();
  let choiceControl = $state<HTMLSelectElement>();
  let blockHeading = $state<HTMLElement>();
  let pair = $state('');
  let comparison = $state<Awaited<ReturnType<BranchworkClient['getConflictDiff']>>>();
  let comparisonError = $state('');
  const reviewedText = $derived(choice === 'worktree' ? review?.worktree.text ?? '' : draft);
  const blocks = $derived(parseConflictBlocks(reviewedText, review?.markerSize));
  const block = $derived(blocks?.[blockIndex]);
  const markersRemain = $derived((choice === 'edit' || choice === 'worktree') && (blocks === null || blocks.length > 0));
  const replacesDraft = $derived(!!choice && choice !== 'edit' && hasConflictDraft(checkoutId, file));
  const stagesDeletion = $derived(choice === 'delete' || (choice === 'worktree' && review?.worktree.missing));
  const stagesMarkers = $derived(markersRemain && keepMarkers);
  const canStage = $derived(!loading && !saving && !needsReload && !!choice && !!review
    && !(choice === 'edit' && changedOutside) && (!markersRemain || keepMarkers) && (!replacesDraft || discardDraft));
  const labels: Record<ConflictChoice, string> = {
    worktree: 'Stage working copy',
    edit: 'Save and stage edited text',
    ours: 'Use Ours for the entire file',
    theirs: 'Use Theirs for the entire file',
    delete: 'Accept file deletion'
  };
  const stageNames = { 1: 'Base', 2: 'Ours', 3: 'Theirs' } as const;
  const stages = [1, 2, 3] as const;
  const pairs = [[1, 2], [1, 3], [2, 3]] as const;
  const availablePairs = $derived(pairs.filter(pair => pair.every(stage => review?.sides.some(side => side.stage === stage && side.text !== null))));

  onMount(() => {
    const attempt = pending.get(target);
    if (attempt) {
      saving = true;
      attempt.finish = onclose;
      attempt.fail = showFailure;
    } else void load();
    return () => { closed = true; };
  });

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

  async function load() {
    loading = true;
    error = '';
    review = null;
    needsReload = false;
    pair = '';
    keepMarkers = false;
    discardDraft = false;
    try {
      const details = await client.getConflict(file);
      if (closed) return;
      let saved = restoreConflictDraft(checkoutId, details);
      if (saved && saved.text === details.worktree.text) {
        forgetConflictDraft(checkoutId, file);
        saved = undefined;
      }
      review = details;
      choice = details.choices.includes('edit') ? 'edit' : '';
      restored = !!saved;
      draft = saved?.text ?? details.worktree.text ?? '';
      draftToken = saved?.token ?? details.token;
      blockIndex = Math.min(saved?.block ?? 0, Math.max(0, (blocks?.length ?? 1) - 1));
      loading = false;
      await tick();
      if (block) selectBlock();
      if (document.activeElement === document.body || document.activeElement?.matches('[aria-label="Close editor"]')) {
        choiceControl?.focus({ preventScroll: true });
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  function remember() {
    if (!review) return;
    keepMarkers = false;
    saveConflictDraft(checkoutId, review, checkoutStore.action?.recovery?.stamp, draftToken, draft, blockIndex);
  }

  function useText(text: string) {
    if (!review) return;
    draft = text;
    draftToken = review.token;
    restored = false;
    blockIndex = 0;
    remember();
    editor?.focus();
  }

  async function showBlock(index: number) {
    blockIndex = index;
    remember();
    await tick();
    selectBlock();
    blockHeading?.focus({ preventScroll: true });
  }

  function selectBlock() {
    if (!editor || !block) return;
    const start = draft.slice(0, block.start).replace(/\r\n?/g, '\n').length;
    const end = draft.slice(0, block.end).replace(/\r\n?/g, '\n').length;
    editor.setSelectionRange(start, end);
    // wrap="off" keeps logical lines aligned with the text shown in the editor.
    const line = draft.slice(0, block.start).split(/\r\n?|\n/).length - 1;
    editor.scrollTop = Math.max(0, line - 1) * parseFloat(getComputedStyle(editor).lineHeight);
  }

  function chooseBlock(side: 'ours' | 'theirs' | 'both') {
    if (!block || !blocks) return;
    const next = Math.min(blockIndex, Math.max(0, blocks.length - 2));
    draft = resolveConflictBlock(draft, block, side);
    if (blocks?.length) void showBlock(next);
    else {
      remember();
      editor?.focus({ preventScroll: true });
    }
  }

  async function showFailure(reason: string, notify: () => void) {
    saving = loading = false;
    error = reason;
    needsReload = true;
    await tick();
    const retry = document.getElementById(retryId);
    if (closed || retry?.closest('[hidden]')) {
      notify();
    } else if (document.activeElement === document.body) retry?.focus();
  }

  async function save() {
    if (!review || !choice || !canStage || pending.has(target)) return;
    // The parent can already be showing another checkout when this write returns.
    const checkout = checkoutId;
    const path = file;
    const key = target;
    const origin = reviewCheckout(checkout);
    function notify(reason?: string) {
      const away = checkoutStore.id && checkoutStore.id !== checkout;
      // A second folder with the same name may have just been opened.
      const label = away && checkoutStore.status?.repo === origin.label ? origin.path || checkout : origin.label;
      const where = away ? ` in ${label}` : '';
      const detail = away ? path : `${origin.label} · ${path}`;
      if (reason !== undefined) toasts.notify(`Could not stage conflict resolution${where}.`, 'error', `${detail} — ${reason}`);
      else toasts.notify(`Conflict resolution staged${where}.`, 'success', detail);
    }
    const attempt = { finish: onclose, fail: showFailure };
    pending.set(key, attempt);
    saving = true;
    error = '';
    try {
      await client.resolveConflict(review, choice, draft);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      void attempt.fail(reason, () => notify(reason));
      return;
    } finally {
      pending.delete(key);
    }
    forgetConflictDraft(checkout, path);
    attempt.finish(checkout);
    if (checkoutStore.id === checkout) await checkoutStore.refresh();
    notify();
  }
</script>

<Modal title="Resolve conflict" subtitle={file} inline={true} size="fullscreen" busy={saving} {error}>
  {#if saving && !review}
    <p role="status">Staging resolution…</p>
  {:else if loading}
    <p role="status">Loading conflict review…</p>
  {:else if review}
    {#if review.operation === 'rebase'}
      <p class="muted">Ours includes the new base and commits already replayed. Theirs is the commit Git is replaying now.</p>
    {:else if review.operation === 'revert'}
      <p class="muted">Ours is the current checkout. Theirs is the version before the commit you’re undoing.</p>
    {/if}
    <details class="versions">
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
          <DiffViewer patch={comparison.text} {file} checkout={checkoutId} readonly />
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
    {#if restored && !review.choices.includes('edit')}
      <details>
        <summary>Editing is unavailable. View your unstaged draft</summary>
        <pre class="workflow-preview">{draft}</pre>
      </details>
    {/if}
    {#if review.choices.length}
      <label>
        Resolution
        <select bind:this={choiceControl} bind:value={choice} disabled={saving} onchange={() => {
          keepMarkers = false;
          discardDraft = false;
          void tick().then(selectBlock);
        }}>
          <option value="">Choose a resolution</option>
          {#each review.choices as option}
            {#if !(option === 'delete' && review.worktree.missing)}
              <option value={option}>{option === 'worktree' && review.worktree.missing ? 'Stage file deletion' : labels[option]}</option>
            {/if}
          {/each}
        </select>
      </label>
      {#if choice === 'edit'}
        {#if changedOutside}
          <p role="status">The working copy changed. Review it before replacing it with your draft.</p>
          <details open>
            <summary>Current working copy</summary>
            <pre class="workflow-preview">{review.worktree.text}</pre>
          </details>
          <div class="inline">
            <Button onclick={() => useText(review?.worktree.text ?? '')} disabled={saving}>Use current working copy text</Button>
            <Button onclick={() => useText(draft)} disabled={saving}>Keep my draft</Button>
          </div>
        {:else if restored}
          <p class="muted" role="status">Draft restored for this session. Nothing has been staged.</p>
        {/if}
        {#if block && blocks}
          <section class="block" aria-label="Current conflict">
            <header>
              <h3 bind:this={blockHeading} tabindex="-1">Conflict {blockIndex + 1} of {blocks.length}</h3>
              <Button size="sm" onclick={() => showBlock(blockIndex - 1)} disabled={saving || blockIndex === 0}>Previous conflict</Button>
              <Button size="sm" onclick={() => showBlock(blockIndex + 1)} disabled={saving || blockIndex >= blocks.length - 1}>Next conflict</Button>
              <Button size="sm" onclick={() => chooseBlock('both')} disabled={saving}>Keep both</Button>
            </header>
            {#key block}
              {#each (['ours', 'theirs'] as const) as side}
                {@const label = side === 'ours' ? 'Ours' : 'Theirs'}
                <div class="side">
                  <header>
                    <strong>{label}</strong>
                    <span title={review.sideNames[side]}>{review.sideNames[side]}</span>
                    <Button size="sm" onclick={() => chooseBlock(side)} disabled={saving}>Keep {label}</Button>
                  </header>
                  {#if block[side]}<pre>{block[side]}</pre>{:else}<em>No lines on this side</em>{/if}
                </div>
              {/each}
            {/key}
          </section>
        {/if}
        <label>
          Resolved text
          <textarea bind:this={editor} value={draft} wrap="off" spellcheck="false" disabled={saving}
            oninput={(event) => {
              draft = applyTextareaEdit(draft, event.currentTarget.value);
              blockIndex = Math.min(blockIndex, Math.max(0, (blocks?.length ?? 1) - 1));
              remember();
            }}></textarea>
        </label>
      {:else if choice === 'worktree'}
        {#if review.worktree.missing}
          <p>The file is missing from the working copy. Git will stage its deletion.</p>
        {:else if review.worktree.text === null}
          <p>Text preview unavailable. Check the working copy in your editor before staging.</p>
        {:else if review.worktree.text === ''}
          <p>The working copy is empty. Git will stage an empty file.</p>
        {:else}
          <pre class="workflow-preview" aria-label="Working copy">{review.worktree.text}</pre>
        {/if}
      {:else if choice === 'ours' || choice === 'theirs'}
        <p>Replace the entire working copy of this file with {choice === 'ours' ? 'Ours' : 'Theirs'}{review.sideNames[choice] ? ` · ${review.sideNames[choice]}` : ''} and stage it.</p>
      {:else if choice === 'delete'}
        <p>Git will remove this file from the working copy and stage its deletion.</p>
      {/if}
    {:else}
      <p>Resolve this file in your editor, then refresh Branchwork.</p>
    {/if}
  {/if}
  {#if error && !loading}<Button id={retryId} onclick={load}>Reload conflict review</Button>{/if}
  {#snippet footer()}
    {#if review && replacesDraft}
      <label class="checkbox"><input type="checkbox" bind:checked={discardDraft} disabled={saving} /> Discard my draft when staging</label>
    {/if}
    {#if review && markersRemain}
      <label class="checkbox"><input type="checkbox" bind:checked={keepMarkers} disabled={saving} /> Stage with remaining conflict markers</label>
    {/if}
    <Button variant={stagesDeletion || stagesMarkers ? 'danger' : 'primary'} onclick={save} disabled={!canStage}>
      {stagesDeletion ? 'Stage deletion' : stagesMarkers ? 'Stage with markers' : 'Stage resolution'}
    </Button>
  {/snippet}
</Modal>

<style>
  .versions, .block, label { min-width: 0; }
  .versions summary { cursor: pointer; overflow-wrap: anywhere; }
  .versions[open] > * { margin-bottom: 8px; }
  .block { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  header { display: flex; align-items: center; gap: 8px; }
  .block > header { grid-column: 1 / -1; flex-wrap: wrap; }
  h3 { margin-right: auto; font-size: 13px; }
  h3:focus-visible { outline: 2px solid var(--color-accent); }
  .side { border: 1px solid var(--color-line-strong); border-radius: 5px; min-width: 0; overflow: hidden; }
  .side header { padding: 5px 8px; background: var(--color-side); border-bottom: 1px solid var(--color-line); }
  .side span { margin-right: auto; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--color-muted); font-size: 12px; }
  .side pre, .side em { display: block; margin: 0; padding: 9px; max-height: 20vh; overflow: auto; font: 12px/1.5 var(--font-mono); }
  .side em { color: var(--color-muted); }
  textarea { min-height: clamp(180px, 33vh, 460px); font: 12px/18px var(--font-mono); white-space: pre; }
  @media (max-width: 640px) { .block { grid-template-columns: minmax(0, 1fr); } }
</style>
