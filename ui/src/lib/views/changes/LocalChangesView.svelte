<script lang="ts">
  import { BranchworkClient, type DiscardHunkSnapshot } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import ChangedFilesPane from './ChangedFilesPane.svelte';
  import CommitComposer from './CommitComposer.svelte';
  import DiffViewer from '../diff/DiffViewer.svelte';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import DiscardHunkModal from '../../modals/DiscardHunkModal.svelte';

  let { onaction }: { onaction: (action: string) => void } = $props();
  let discard = $state.raw<{ client: BranchworkClient; snapshot: DiscardHunkSnapshot; subtitle: string }>();
  const untracked = $derived(checkoutStore.status?.untracked?.includes(checkoutStore.selectedFile));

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

</script>

<section class="view changes-view">
  <SplitPanes storageKey="changes" initial={300} horizontal>
    {#snippet first()}<div class="changes-stack"><ChangedFilesPane {onaction} /><CommitComposer {onaction} /></div>{/snippet}
    {#snippet second()}
      <div class="worktree-diff">
        <PaneHeader title={checkoutStore.selectedFile || 'Diff'} />
        <DiffViewer
          patch={checkoutStore.activePatch}
          file={checkoutStore.selectedFile}
          staged={checkoutStore.selectedArea === 'staged'}
          onstage={(hunk) => checkoutStore.selectedArea === 'staged' ? checkoutStore.unstageHunk(hunk) : checkoutStore.stageHunk(hunk)}
          ondiscard={untracked ? undefined : reviewDiscard}
          onstagelines={(hunk, lines) => checkoutStore.stageLines(hunk, lines)}
        />
      </div>
    {/snippet}
  </SplitPanes>
</section>

{#if discard && discard.client.checkout === checkoutStore.id}
  {@const { client, snapshot, subtitle } = discard}
  <DiscardHunkModal {client} {snapshot} {subtitle} onclose={() => discard = undefined} ondiscard={() => checkoutStore.refreshAfterDiscard(client.checkout ?? '', [snapshot.file])} />
{/if}
