<script lang="ts">
  import { BranchworkClient, type CheckoutRevision, type DiscardHunkSnapshot } from '../../api/client';
  import { tick } from 'svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import ChangedFilesPane from './ChangedFilesPane.svelte';
  import CommitComposer from './CommitComposer.svelte';
  import DiffViewer from '../diff/DiffViewer.svelte';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import DiscardHunkModal from '../../modals/DiscardHunkModal.svelte';
  import DeleteUntrackedModal from '../../modals/DeleteUntrackedModal.svelte';
  import FilePatchExportModal from '../../modals/FilePatchExportModal.svelte';

  let { onaction }: { onaction: (action: string) => void } = $props();
  let discard = $state.raw<{ client: BranchworkClient; snapshot: DiscardHunkSnapshot; subtitle: string }>();
  let deleting = $state.raw<{ client: BranchworkClient; revision: CheckoutRevision; paths: string[] }>();
  let exporting = $state.raw<{
    client: BranchworkClient;
    paths: Record<'staged' | 'unstaged' | 'working', string[]>;
    initialArea: 'staged' | 'unstaged';
  }>();
  let reviewArea = $state<'staged' | 'partial' | null>(null);
  let query = $state('');
  let filesPane = $state<HTMLDivElement>();
  const untracked = $derived(checkoutStore.status?.untracked?.includes(checkoutStore.selectedFile));
  $effect(() => {
    checkoutStore.id;
    discard = undefined;
    deleting = undefined;
    exporting = undefined;
  });

  async function reviewStaged(partial = false) {
    const unstaged = new Set(checkoutStore.changedFiles.filter(file => !file.staged).map(file => file.path));
    const staged = checkoutStore.changedFiles.filter(file => file.staged && (!partial || unstaged.has(file.path)));
    const current = checkoutStore.selectedArea === 'staged' ? staged.find(file => file.path === checkoutStore.selectedFile) : undefined;
    const file = current ?? staged[0];
    if (!file) return;
    reviewArea = partial ? 'partial' : 'staged';
    query = '';
    const selection = checkoutStore.selectFile(file.path, 'staged');
    await tick();
    const row = filesPane?.querySelector<HTMLButtonElement>('.changed-file.selected');
    row?.focus();
    await selection;
  }

  function reviewDiscard(hunk: number) {
    const { id, status, selectedFile: file, selectedArea, activePatchToken: snapshot } = checkoutStore;
    if (!file || selectedArea !== 'unstaged' || !snapshot || !status?.tree ||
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

<section class="view changes-view">
  <SplitPanes storageKey="changes" initial={300} horizontal>
    {#snippet first()}<div class="changes-stack" bind:this={filesPane}>
      <ChangedFilesPane {onaction} ondelete={reviewDelete} onexport={exportPatch} bind:query bind:reviewArea />
      {#if !checkoutStore.action?.operation}<CommitComposer {onaction} onreviewstaged={reviewStaged} />{/if}
    </div>{/snippet}
    {#snippet second()}
      <div class="worktree-diff">
        <PaneHeader title={checkoutStore.selectedFile || 'Diff'} />
        <DiffViewer
          patch={checkoutStore.activePatch}
          file={checkoutStore.selectedFile}
          staged={checkoutStore.selectedArea === 'staged'}
          onstage={checkoutStore.action?.operation || checkoutStore.busy ? undefined : (hunk) => checkoutStore.selectedArea === 'staged' ? checkoutStore.unstageHunk(hunk) : checkoutStore.stageHunk(hunk)}
          ondiscard={untracked || checkoutStore.action?.operation || checkoutStore.busy ? undefined : reviewDiscard}
          onstagelines={checkoutStore.action?.operation || checkoutStore.busy ? undefined : (hunk, lines) => checkoutStore.stageLines(hunk, lines)}
        />
      </div>
    {/snippet}
  </SplitPanes>
</section>

{#if discard && discard.client.checkout === checkoutStore.id}
  {@const review = discard}
  <DiscardHunkModal {...review} onclose={() => { if (discard === review) discard = undefined; }}
    ondiscard={() => checkoutStore.refreshAfterDiscard(review.client.checkout ?? '', [review.snapshot.file])} />
{/if}
{#if deleting && deleting.client.checkout === checkoutStore.id}
  {@const review = deleting}
  <DeleteUntrackedModal {...review} onclose={() => { if (deleting === review) deleting = undefined; }} />
{/if}
{#if exporting && exporting.client.checkout === checkoutStore.id}
  {@const review = exporting}
  <FilePatchExportModal {...review} onclose={() => { if (exporting === review) exporting = undefined; }} />
{/if}
