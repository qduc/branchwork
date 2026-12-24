<script lang="ts">
  import { BranchworkClient, type CheckoutRevision, type DiscardHunkSnapshot } from '../../api/client';
  import { tick } from 'svelte';
  import { ArrowLeftRight, Maximize2, Minimize2 } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import ChangedFilesPane from './ChangedFilesPane.svelte';
  import CommitComposer from './CommitComposer.svelte';
  import SwitchRecovery from './SwitchRecovery.svelte';
  import DiffViewer from '../diff/DiffViewer.svelte';
  import DiscardConfirmModal from '../../modals/DiscardConfirmModal.svelte';
  import DiscardHunkModal from '../../modals/DiscardHunkModal.svelte';
  import DeleteUntrackedModal from '../../modals/DeleteUntrackedModal.svelte';

  let { onaction, openLocalDiff = $bindable() }: { onaction: (action: string) => void; openLocalDiff?: () => void } = $props();
  let discard = $state.raw<{ client: BranchworkClient; snapshot: DiscardHunkSnapshot; subtitle: string }>();
  let discardFiles = $state.raw<{ checkout: string; paths: string[] }>();
  let deleting = $state.raw<{ client: BranchworkClient; revision: CheckoutRevision; paths: string[] }>();
  let reviewArea = $state<'staged' | 'partial' | null>(null);
  let reviewQuery = $state('');
  const savedQuery = $derived((preferences.checkoutState[checkoutStore.id] as { changesFilter?: unknown } | undefined)?.changesFilter);
  const query = $derived(reviewArea ? reviewQuery : typeof savedQuery === 'string' ? savedQuery : '');
  const filter = $derived(query.trim().toLowerCase());
  let filesPane = $state<HTMLDivElement>();
  let diffPane = $state<HTMLDivElement>();
  const pending = $derived(checkoutStore.staging);
  let expanded = $state(false);
  let expandedOpener: HTMLElement | undefined;
  let maximized = $state<HTMLDivElement>();
  $effect(() => {
    const region = maximized;
    if (!region) return;
    // Escape inside the maximized diff restores the split.
    const restore = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      void closeExpanded();
    };
    region.addEventListener('keydown', restore);
    return () => region.removeEventListener('keydown', restore);
  });
  let previousPreview = $state<{ patch: string; file: string; staged: boolean }>();
  const untracked = $derived(checkoutStore.status?.untracked?.includes(checkoutStore.selectedFile));
  const reviewingUnstaged = $derived(!!reviewArea && !checkoutStore.action?.operation && checkoutStore.selectedArea === 'unstaged');
  const editingLocked = $derived(reviewingUnstaged || checkoutStore.busy || !!checkoutStore.action?.operation);
  const unstagedPaths = $derived(new Set(checkoutStore.changedFiles.filter(file => !file.staged && !file.conflicts).map(file => file.path)));
  const visibleFiles = $derived(checkoutStore.changedFiles.filter(file =>
    file.path.toLowerCase().includes(filter) &&
    (!reviewArea || checkoutStore.action?.operation || (file.staged && (reviewArea !== 'partial' || unstagedPaths.has(file.path))))
  ));
  const partial = $derived(unstagedPaths.has(checkoutStore.selectedFile) &&
    checkoutStore.changedFiles.some(file => file.staged && file.path === checkoutStore.selectedFile));
  const previewVisible = $derived(visibleFiles.some(file =>
    !file.conflicts && file.path === checkoutStore.selectedFile &&
      (file.staged === (checkoutStore.selectedArea === 'staged') || (reviewingUnstaged && partial))
  ));
  const showPrevious = $derived(previousPreview && (!filter && !reviewArea || visibleFiles.some(file =>
    file.path === previousPreview?.file && file.staged === previousPreview.staged
  )) ? previousPreview : undefined);

  function expandDiff() {
    if (expanded || (!previewVisible && !showPrevious)) return;
    expandedOpener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    expanded = true;
    // Focus moves into the maximized diff so Escape and the toolbar work from the keyboard.
    void tick().then(() => document.querySelector<HTMLElement>('#expandedWorktreeDiff [aria-label="Restore diff"]')?.focus());
  }

  async function closeExpanded() {
    expanded = false;
    await tick();
    if (expandedOpener?.isConnected && expandedOpener !== document.body) expandedOpener.focus();
    else if (expandedOpener?.getAttribute('aria-label') === 'Expand diff') {
      diffPane?.querySelector<HTMLButtonElement>('[aria-label="Expand diff"]')?.focus();
    } else {
      filesPane?.querySelector<HTMLButtonElement>('.changed-file.selected')?.focus();
    }
    expandedOpener = undefined;
  }

  $effect(() => {
    openLocalDiff = previewVisible || showPrevious ? expandDiff : undefined;
    return () => { openLocalDiff = undefined; };
  });

  function setQuery(value: string) {
    if (reviewArea) reviewQuery = value;
    else if (checkoutStore.id) preferences.rememberCheckout(checkoutStore.id, { changesFilter: value });
  }

  $effect(() => {
    checkoutStore.id;
    discard = undefined;
    discardFiles = undefined;
    deleting = undefined;
    reviewArea = null;
    reviewQuery = '';
    expanded = false;
    previousPreview = undefined;
  });

  $effect(() => {
    const review = () => void reviewStaged();
    window.addEventListener('branchwork:review-staged', review);
    return () => window.removeEventListener('branchwork:review-staged', review);
  });

  $effect(() => {
    const { id, selectedFile } = checkoutStore;
    if (!id || selectedFile || pending || checkoutStore.busy) return;
    const first = visibleFiles.find(file => !file.conflicts);
    if (!first) return;
    let cancelled = false;
    // Load a default after the store has restored its saved selection or resolved a moved file.
    void tick().then(() => {
      if (!cancelled && checkoutStore.id === id && !checkoutStore.selectedFile) {
        void checkoutStore.selectFile(first.path, first.staged ? 'staged' : 'unstaged');
      }
    });
    return () => { cancelled = true; };
  });

  async function reviewStaged(partial = false) {
    const staged = checkoutStore.changedFiles.filter(file => file.staged && (!partial || unstagedPaths.has(file.path)));
    const current = staged.find(file => file.path === checkoutStore.selectedFile);
    const file = current ?? staged[0];
    if (!file) return;
    previousPreview = undefined;
    reviewArea = partial ? 'partial' : 'staged';
    reviewQuery = '';
    const selection = checkoutStore.selectFile(file.path, 'staged');
    await tick();
    const row = filesPane?.querySelector<HTMLButtonElement>('.changed-file.selected');
    row?.focus();
    await selection;
  }

  function reviewDiscard(hunk: number) {
    const { id, status, selectedFile: file, selectedArea, activePatchToken: snapshot } = checkoutStore;
    if (!previewVisible || !file || selectedArea !== 'unstaged' || !snapshot || !status?.tree ||
      status.head === undefined || status.currentRef === undefined) return;
    discard = {
      client: new BranchworkClient(id),
      snapshot: { file, hunk, snapshot, tree: status.tree, head: status.head, currentRef: status.currentRef },
      subtitle: checkoutStore.operationLabel(status)
    };
  }

  function reviewDelete(paths: string[]) {
    const { id, status } = checkoutStore;
    if (!paths.length || !status?.tree || status.head === undefined || status.currentRef === undefined) return;
    deleting = {
      client: new BranchworkClient(id),
      revision: { tree: status.tree, head: status.head, currentRef: status.currentRef },
      paths
    };
  }


</script>

{#snippet expandButton()}
  {#if partial && !showPrevious}
    {@const other = checkoutStore.selectedArea === 'staged' ? 'unstaged' : 'staged'}
    {@const label = `Show ${other} changes for ${checkoutStore.selectedFile}`}
    <button type="button" class="switch-area" title={label} aria-label={label}
      onclick={() => checkoutStore.selectFile(checkoutStore.selectedFile, other)}>
      <ArrowLeftRight size={14} /><span>Show {other}</span>
    </button>
  {/if}
  {#if expanded}<IconButton label="Restore diff" onclick={closeExpanded}><Minimize2 size={15} /></IconButton>
  {:else}<IconButton label="Expand diff" onclick={expandDiff}><Maximize2 size={15} /></IconButton>{/if}
{/snippet}

{#snippet preview()}
  {#if showPrevious}
    <div class="snapshot-banner">
      <span>Previous {showPrevious.staged ? 'staged' : 'unstaged'} diff</span>
      <button onclick={() => previousPreview = undefined}>Show current diff</button>
    </div>
    <DiffViewer patch={showPrevious.patch} checkout={checkoutStore.id} file={showPrevious.file} readonly
      beforeLabel={showPrevious.staged ? 'HEAD' : 'Index'} afterLabel={showPrevious.staged ? 'Index' : 'Working tree'}
      toolbarTail={expandButton} />
  {:else if previewVisible}
    <DiffViewer
      patch={checkoutStore.activePatch}
      checkout={checkoutStore.id}
      file={checkoutStore.selectedFile}
      readingKey={JSON.stringify([checkoutStore.id, checkoutStore.selectedFile, checkoutStore.selectedArea])}
      loading={checkoutStore.patchLoading} {pending}
      error={checkoutStore.patchError}
      staged={checkoutStore.selectedArea === 'staged'}
      onstage={editingLocked ? undefined : (hunk) => checkoutStore.selectedArea === 'staged' ? checkoutStore.unstageHunk(hunk) : checkoutStore.stageHunk(hunk)}
      ondiscard={untracked || editingLocked ? undefined : reviewDiscard}
      onstagelines={editingLocked ? undefined : (hunk, lines) => checkoutStore.stageLines(hunk, lines)}
      toolbarTail={expandButton}
    />
  {:else}
    {#if checkoutStore.status?.changedCount === 0 && !checkoutStore.blockedSwitch && !checkoutStore.action?.operation}
      {#if checkoutStore.status.head === ''}
        <p class="preview-empty">Add a file to this checkout, then stage it here to make your first commit on {checkoutStore.status.branch}.</p>
      {:else}
        <p class="preview-empty">No local changes on {checkoutStore.status.branch}.
          <button class="button sm secondary" onclick={() => onaction('stashes')}>Review stashes…</button>
        </p>
      {/if}
    {:else}
      <p class="preview-empty">Select a shown file to preview its changes.</p>
    {/if}
  {/if}
{/snippet}

<section class="view changes-view">
  <SwitchRecovery {onaction} {pending} />
  <SplitPanes storageKey="changes" initial={310} horizontal>
    {#snippet first()}<div class="changes-stack" bind:this={filesPane}>
      <ChangedFilesPane {onaction} ondelete={reviewDelete} ondiscard={(paths) => discardFiles = { checkout: checkoutStore.id, paths }}
        onexpand={expandDiff} onselect={() => previousPreview = undefined}
        onkeeppreview={(preview) => previousPreview = preview}
        {visibleFiles} bind:query={() => query, setQuery} bind:reviewArea>
        {#snippet composer(shownStaged)}
          {#if !checkoutStore.action?.operation}
            <CommitComposer {shownStaged} {onaction} {pending} onreviewstaged={reviewStaged}
              oncommitted={() => { reviewArea = null; previousPreview = undefined; }} />
          {/if}
        {/snippet}
      </ChangedFilesPane>
    </div>{/snippet}
    {#snippet second()}
      <div class="worktree-diff" bind:this={diffPane}>
        {#if !expanded}{@render preview()}{/if}
      </div>
    {/snippet}
  </SplitPanes>
  <!-- Maximizing covers the file list in place; the list and the commit draft stay mounted underneath. -->
  {#if expanded}
    <div id="expandedWorktreeDiff" class="worktree-diff maximized" role="region" aria-label="Maximized diff" bind:this={maximized}>
      {@render preview()}
    </div>
  {/if}
</section>

{#if discard && discard.client.checkout === checkoutStore.id}
  {@const review = discard}
  <DiscardHunkModal {...review} onclose={() => { if (discard === review) discard = undefined; }}
    onrefresh={() => checkoutStore.refreshAfterDiscard(review.client.checkout ?? '', [review.snapshot.file])} />
{/if}
{#if discardFiles && discardFiles.checkout === checkoutStore.id}
  {@const review = discardFiles}
  <DiscardConfirmModal {...review} onclose={() => { if (discardFiles === review) discardFiles = undefined; }} />
{/if}

<style>
  .switch-area { display: flex; align-items: center; gap: 5px; height: 26px; padding: 0 6px; border-radius: 4px; color: var(--color-accent); white-space: nowrap; }
  .switch-area span { min-width: 14ch; text-align: left; }
  .switch-area:hover { background: var(--color-selection); }
  @container patch (max-width: 690px) { .switch-area span { display: none; } }
  .changes-stack, .worktree-diff {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .changes-stack { background: var(--color-panel); font-size: 13px; }
  .preview-empty { padding: 12px; margin: 0; color: var(--color-muted); }
  .snapshot-banner { display: flex; justify-content: space-between; gap: 8px; padding: 6px 10px; color: var(--color-muted); font-size: 12px; }
  .snapshot-banner button { color: var(--color-accent); }
  .changes-view { position: relative; }
  .maximized { position: absolute; inset: 0; z-index: 5; background: var(--color-bg); }
</style>
{#if deleting && deleting.client.checkout === checkoutStore.id}
  {@const review = deleting}
  <DeleteUntrackedModal {...review} onclose={() => { if (deleting === review) deleting = undefined; }} />
{/if}

