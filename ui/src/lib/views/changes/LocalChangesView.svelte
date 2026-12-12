<script lang="ts">
  import { BranchworkClient, type CheckoutRevision, type DiscardHunkSnapshot } from '../../api/client';
  import { tick } from 'svelte';
  import { Maximize2 } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import ChangedFilesPane from './ChangedFilesPane.svelte';
  import CommitComposer from './CommitComposer.svelte';
  import DiffViewer from '../diff/DiffViewer.svelte';
  import DiscardConfirmModal from '../../modals/DiscardConfirmModal.svelte';
  import DiscardHunkModal from '../../modals/DiscardHunkModal.svelte';
  import DeleteUntrackedModal from '../../modals/DeleteUntrackedModal.svelte';
  import FilePatchExportModal from '../../modals/FilePatchExportModal.svelte';

  let { onaction, openLocalDiff = $bindable() }: { onaction: (action: string) => void; openLocalDiff?: () => void } = $props();
  let discard = $state.raw<{ client: BranchworkClient; snapshot: DiscardHunkSnapshot; subtitle: string }>();
  let discardFiles = $state.raw<{ checkout: string; paths: string[] }>();
  let deleting = $state.raw<{ client: BranchworkClient; revision: CheckoutRevision; paths: string[] }>();
  let exporting = $state.raw<{
    client: BranchworkClient;
    paths: Record<'staged' | 'unstaged' | 'working', string[]>;
    initialArea: 'staged' | 'unstaged';
  }>();
  let reviewArea = $state<'staged' | 'partial' | null>(null);
  let reviewQuery = $state('');
  const savedQuery = $derived((preferences.checkoutState[checkoutStore.id] as { changesFilter?: unknown } | undefined)?.changesFilter);
  const query = $derived(reviewArea ? reviewQuery : typeof savedQuery === 'string' ? savedQuery : '');
  const filter = $derived(query.trim().toLowerCase());
  let filesPane = $state<HTMLDivElement>();
  let diffPane = $state<HTMLDivElement>();
  let pending = $state(false);
  let expanded = $state(false);
  let expandedOpener: HTMLElement | undefined;
  let previousPreview = $state<{ patch: string; file: string; staged: boolean }>();
  const untracked = $derived(checkoutStore.status?.untracked?.includes(checkoutStore.selectedFile));
  const editingLocked = $derived(pending || checkoutStore.busy || !!checkoutStore.action?.operation);
  const unstagedPaths = $derived(new Set(checkoutStore.changedFiles.filter(file => !file.staged && !file.conflicts).map(file => file.path)));
  const visibleFiles = $derived(checkoutStore.changedFiles.filter(file =>
    file.path.toLowerCase().includes(filter) &&
    (!reviewArea || checkoutStore.action?.operation || (file.staged && (reviewArea !== 'partial' || unstagedPaths.has(file.path))))
  ));
  const previewVisible = $derived(visibleFiles.some(file =>
    !file.conflicts && file.path === checkoutStore.selectedFile && file.staged === (checkoutStore.selectedArea === 'staged')
  ));
  const showPrevious = $derived(previousPreview && (!filter && !reviewArea || visibleFiles.some(file =>
    file.path === previousPreview?.file && file.staged === previousPreview.staged
  )) ? previousPreview : undefined);

  function expandDiff() {
    if (expanded || (!previewVisible && !showPrevious)) return;
    expandedOpener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    expanded = true;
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
    exporting = undefined;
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
    const current = checkoutStore.selectedArea === 'staged' ? staged.find(file => file.path === checkoutStore.selectedFile) : undefined;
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
      subtitle: `${status.repo} · ${status.branch}`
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

  function exportPatch(paths: string[], initialArea: 'staged' | 'unstaged') {
    const { id, changedFiles } = checkoutStore;
    const staged = new Set(changedFiles.filter(file => file.staged).map(file => file.path));
    const unstaged = new Set(changedFiles.filter(file => !file.staged && !file.conflicts).map(file => file.path));
    exporting = {
      client: new BranchworkClient(id),
      paths: { staged: paths.filter(path => staged.has(path)), unstaged: paths.filter(path => unstaged.has(path)), working: paths },
      initialArea
    };
  }

</script>

{#snippet expandButton()}
  <IconButton label="Expand diff" onclick={expandDiff}><Maximize2 size={15} /></IconButton>
{/snippet}

{#snippet preview()}
  {#if showPrevious}
    <div class="snapshot-banner">
      <span>Previous {showPrevious.staged ? 'staged' : 'unstaged'} diff</span>
      <button onclick={() => previousPreview = undefined}>Show current diff</button>
    </div>
    <DiffViewer patch={showPrevious.patch} file={showPrevious.file} readonly
      beforeLabel={showPrevious.staged ? 'HEAD' : 'Index'} afterLabel={showPrevious.staged ? 'Index' : 'Working tree'}
      toolbarTail={expanded ? undefined : expandButton} />
  {:else if previewVisible}
    <DiffViewer
      patch={checkoutStore.activePatch}
      file={checkoutStore.selectedFile}
      readingKey={JSON.stringify([checkoutStore.id, checkoutStore.selectedFile, checkoutStore.selectedArea])}
      loading={checkoutStore.patchLoading}
      error={checkoutStore.patchError}
      staged={checkoutStore.selectedArea === 'staged'}
      onstage={editingLocked ? undefined : (hunk) => checkoutStore.selectedArea === 'staged' ? checkoutStore.unstageHunk(hunk) : checkoutStore.stageHunk(hunk)}
      ondiscard={untracked || editingLocked ? undefined : reviewDiscard}
      onstagelines={editingLocked ? undefined : (hunk, lines) => checkoutStore.stageLines(hunk, lines)}
      toolbarTail={expanded ? undefined : expandButton}
    />
  {:else}
    <p class="preview-empty">Select a shown file to preview its changes.</p>
  {/if}
{/snippet}

<section class="view changes-view">
  <SplitPanes storageKey="changes" initial={310} horizontal>
    {#snippet first()}<div class="changes-stack" bind:this={filesPane}>
      <ChangedFilesPane {onaction} ondelete={reviewDelete} ondiscard={(paths) => discardFiles = { checkout: checkoutStore.id, paths }}
        onexport={exportPatch} onexpand={expandDiff} onselect={() => previousPreview = undefined}
        onkeeppreview={(preview) => previousPreview = preview}
        {visibleFiles} bind:query={() => query, setQuery} bind:reviewArea bind:pending />
      {#if !checkoutStore.action?.operation}<CommitComposer {onaction} {pending} onreviewstaged={reviewStaged} />{/if}
    </div>{/snippet}
    {#snippet second()}
      <div class="worktree-diff" bind:this={diffPane}>
        {#if !expanded}{@render preview()}{/if}
      </div>
    {/snippet}
  </SplitPanes>
</section>

{#if expanded}
  <Modal id="expandedWorktreeDiff" title="Expanded diff" size="fullscreen" open={expanded} onclose={closeExpanded}>
    <div class="worktree-diff">{@render preview()}</div>
  </Modal>
{/if}

{#if discard && discard.client.checkout === checkoutStore.id}
  {@const review = discard}
  <DiscardHunkModal {...review} onclose={() => { if (discard === review) discard = undefined; }}
    ondiscard={() => checkoutStore.refreshAfterDiscard(review.client.checkout ?? '', [review.snapshot.file])} />
{/if}
{#if discardFiles && discardFiles.checkout === checkoutStore.id}
  {@const review = discardFiles}
  <DiscardConfirmModal {...review} onclose={() => { if (discardFiles === review) discardFiles = undefined; }} />
{/if}

<style>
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
  :global(#expandedWorktreeDiff .modal-body) { flex: 1; min-height: 0; padding: 0; }
</style>
{#if deleting && deleting.client.checkout === checkoutStore.id}
  {@const review = deleting}
  <DeleteUntrackedModal {...review} onclose={() => { if (deleting === review) deleting = undefined; }} />
{/if}
{#if exporting && exporting.client.checkout === checkoutStore.id}
  {@const review = exporting}
  <FilePatchExportModal {...review} onclose={() => { if (exporting === review) exporting = undefined; }} />
{/if}
