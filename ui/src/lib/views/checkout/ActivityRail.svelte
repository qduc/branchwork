<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ArchiveRestore, FileCode2, GitCommitHorizontal, History, RadioTower, RotateCcw, Split } from '@lucide/svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  let { view, onview, onaction, children }: {
    view: string;
    children?: Snippet;
    onview: (view: 'history' | 'changes' | 'recovery' | 'outgoing' | 'incoming' | 'remotes') => void;
    onaction: (action: string) => void;
  } = $props();
</script>
<nav class="activity-rail" aria-label="Checkout views">
  <button id="historyNav" class:active={view === 'history'} aria-pressed={view === 'history'} aria-label="Commit history" onclick={() => onview('history')}><History size={15} />Log</button>
  <button id="changesNav" class:active={view === 'changes'} aria-pressed={view === 'changes'} aria-label="Local changes" onclick={() => onview('changes')}>
    <FileCode2 size={15} />Local Changes
    {#if checkoutStore.status?.changedCount}<span class="badge-dot">{checkoutStore.status.changedCount}</span>{/if}
  </button>
  {@render children?.()}
  <span class="rail-spacer"></span>
  <IconButton label="Outgoing commits" onclick={() => onaction('network:outgoing')}><GitCommitHorizontal size={17} /></IconButton>
  <IconButton label="Incoming commits" onclick={() => onaction('network:incoming')}><RotateCcw size={17} /></IconButton>
  <IconButton label="Remotes" onclick={() => onaction('remote-settings')}><RadioTower size={17} /></IconButton>
  <IconButton id="worktreesNav" label="Worktrees" onclick={() => onaction('worktrees')}><Split size={17} /></IconButton>
  <span class="rail-rule"></span>
  <IconButton label="History backups" onclick={() => onaction('backups')}><ArchiveRestore size={17} /></IconButton>
</nav>
