<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ArchiveRestore, FileCode2, ArrowUpFromLine, History, RadioTower, ArrowDownToLine, Split } from '@lucide/svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import type { CheckoutView } from '../../stores/router.svelte';
  let { view, onview, children }: {
    view: string;
    children?: Snippet;
    onview: (view: CheckoutView) => void;
  } = $props();
</script>
<nav class="activity-rail" aria-label="Checkout views">
  <button id="historyNav" class:active={view === 'history'} aria-pressed={view === 'history'} aria-label="Log · Commit history" onclick={() => onview('history')}><History size={15} />Log</button>
  <button id="changesNav" class:active={view === 'changes'} aria-pressed={view === 'changes'}
    aria-label={checkoutStore.status ? 'Local changes ' + checkoutStore.status.changedCount : 'Local changes'} onclick={() => onview('changes')}>
    <FileCode2 size={15} />Local Changes
    <span aria-hidden="true" class="badge-dot" class:quiet={!checkoutStore.status?.changedCount}>{checkoutStore.status?.changedCount ?? '–'}</span>
  </button>
  {@render children?.()}
  <IconButton label="Outgoing commits" active={view === 'outgoing'} onclick={() => onview('outgoing')}><ArrowUpFromLine size={17} /></IconButton>
  <IconButton label="Incoming commits" active={view === 'incoming'} onclick={() => onview('incoming')}><ArrowDownToLine size={17} /></IconButton>
  <IconButton label="Remotes" active={view === 'remotes'} onclick={() => onview('remotes')}><RadioTower size={17} /></IconButton>
  <IconButton id="worktreesNav" label="Worktrees" active={view === 'worktrees'} onclick={() => onview('worktrees')}><Split size={17} /></IconButton>
  <span class="rail-rule"></span>
  <IconButton label="History backups" active={view === 'backups'} onclick={() => onview('backups')}><ArchiveRestore size={17} /></IconButton>
</nav>
