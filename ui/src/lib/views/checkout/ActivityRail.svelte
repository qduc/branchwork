<script lang="ts">
  import { ArchiveRestore, FileCode2, GitCommitHorizontal, History, RadioTower, RotateCcw, Split } from '@lucide/svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  let { view, onview, onaction }: {
    view: string;
    onview: (view: 'history' | 'changes' | 'recovery' | 'outgoing' | 'incoming' | 'remotes') => void;
    onaction: (action: string) => void;
  } = $props();
</script>
<nav class="activity-rail" aria-label="Checkout views">
  <IconButton id="historyNav" label="Commit history" active={view === 'history'} onclick={() => onview('history')}><History size={17} /></IconButton>
  <IconButton id="changesNav" label="Local changes" active={view === 'changes'} badge={checkoutStore.status?.changedCount} onclick={() => onview('changes')}><FileCode2 size={17} /></IconButton>
  <span class="rail-rule"></span>
  <IconButton label="Outgoing commits" active={view === 'outgoing'} onclick={() => onview('outgoing')}><GitCommitHorizontal size={17} /></IconButton>
  <IconButton label="Incoming commits" active={view === 'incoming'} onclick={() => onview('incoming')}><RotateCcw size={17} /></IconButton>
  <IconButton label="Remotes" active={view === 'remotes'} onclick={() => onview('remotes')}><RadioTower size={17} /></IconButton>
  <IconButton id="worktreesNav" label="Worktrees" onclick={() => onaction('worktrees')}><Split size={17} /></IconButton>
  <span class="rail-spacer"></span>
  <IconButton label="History backups" onclick={() => onaction('backups')}><ArchiveRestore size={17} /></IconButton>
</nav>
