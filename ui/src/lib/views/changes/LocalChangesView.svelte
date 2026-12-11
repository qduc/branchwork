<script lang="ts">
  import { checkoutStore } from '../../stores/checkout.svelte';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import ChangedFilesPane from './ChangedFilesPane.svelte';
  import CommitComposer from './CommitComposer.svelte';
  import DiffViewer from '../diff/DiffViewer.svelte';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  let { onaction }: { onaction: (action: string) => void } = $props();
</script>
<section class="view changes-view">
  <SplitPanes storageKey="changes" initial={300} horizontal>
    {#snippet first()}<div class="changes-stack"><ChangedFilesPane {onaction} /><CommitComposer {onaction} /></div>{/snippet}
    {#snippet second()}<div class="worktree-diff"><PaneHeader title={checkoutStore.selectedFile || 'Diff'} /><DiffViewer
      patch={checkoutStore.activePatch}
      file={checkoutStore.selectedFile}
      staged={checkoutStore.selectedArea === 'staged'}
      onstage={(hunk) => void (checkoutStore.selectedArea === 'staged' ? checkoutStore.unstageHunk(hunk) : checkoutStore.stageHunk(hunk))}
      ondiscard={() => onaction('discard')}
      onstagelines={(hunk, lines) => void checkoutStore.stageLines(hunk, lines)}
    /></div>{/snippet}
  </SplitPanes>
</section>
