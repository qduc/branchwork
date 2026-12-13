<script lang="ts">
  import CommandBar from './CommandBar.svelte';
  import type { CommandId } from './commands';
  import LayoutModal from '../../modals/LayoutModal.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import StatusBar from './StatusBar.svelte';
  import { observeBranch, switchPreviousBranch } from './branchSidebar.svelte';
  import { router, type CheckoutView } from '../../stores/router.svelte';
  import TopBar from './TopBar.svelte';
  import ActivityRail from './ActivityRail.svelte';
  import ExplorerSidebar from './ExplorerSidebar.svelte';
  import OperationBanners from './OperationBanners.svelte';
  import RecoveryPanel from './RecoveryPanel.svelte';
  import RemotesPanel from './RemotesPanel.svelte';
  import WorktreesPanel from './WorktreesPanel.svelte';
  import BackupsPanel from './BackupsPanel.svelte';
  import DivergencePanel from './DivergencePanel.svelte';
  import HistoryView from '../history/HistoryView.svelte';
  import LocalChangesView from '../changes/LocalChangesView.svelte';
  let toolsOpen = $state(false);
  let { covered, checkoutId, initialView, onaction, ondiff }: { covered: boolean; checkoutId: string; initialView?: CheckoutView; onaction: (action: string) => void; ondiff: (id: string, path: string, parent?: string, oldPath?: string, pin?: boolean) => void } = $props();
  let view = $state<CheckoutView>('history');
  let layoutOpen = $state(false);
  let openLocalDiff = $state<() => void>();
  let openSelectedDiff = $state<() => void>();
  const useLayout = $derived(view === 'history' || preferences.hasActiveLayout);
  const smallWindow = window.matchMedia('(max-width: 880px)');
  let narrow = $state(smallWindow.matches);
  const sidebar = $derived(!narrow && useLayout ? !preferences.drawerCollapsed : toolsOpen);
  async function command(id: CommandId) {
    if (id === 'layout') layoutOpen = true;
    else if (id === 'previous-branch') void switchPreviousBranch();
    else if (id === 'history') chooseView('history');
    else if (id === 'commit') {
      chooseView('changes');
      await tick();
      document.getElementById('msg')?.focus();
    } else if (id === 'diff') {
      if (view === 'history') openSelectedDiff?.();
      else openLocalDiff?.();
    } else if (id === 'search') {
      document.querySelector<HTMLInputElement>('input[aria-keyshortcuts="/"]')?.focus();
    } else onaction(id);
  }
  let viewCheckout = '';
  let lastInitialView: CheckoutView | undefined;
  $effect(() => {
    if (viewCheckout !== checkoutId || lastInitialView !== initialView) {
      toolsOpen = false;
      if (viewCheckout !== checkoutId) layoutOpen = false;
      viewCheckout = checkoutId;
      lastInitialView = initialView;
      view = initialView ?? (preferences.checkoutState[checkoutId] as { view?: CheckoutView } | undefined)?.view ?? 'history';
    }
  });
  $effect.pre(() => {
    if (checkoutStore.id !== checkoutId) checkoutStore.configure(checkoutId);
  });
  $effect(() => {
    const id = checkoutStore.id;
    const ref = checkoutStore.status?.currentRef;
    untrack(() => observeBranch(id, ref));
  });
  onMount(() => {
    function resize() {
      narrow = smallWindow.matches;
      toolsOpen = false;
    }
    smallWindow.addEventListener('change', resize);
    void workspaceStore.load();
    let checking = false;
    async function check() {
      if (checking || document.hidden || document.querySelector('[role=dialog],.context-menu')) return;
      checking = true;
      try { await checkoutStore.checkLocalChanges(); }
      finally { checking = false; }
    }
    const timer = window.setInterval(check, 5000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      smallWindow.removeEventListener('change', resize);
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      checkoutStore.dispose();
    };
  });
  function chooseView(next: CheckoutView) {
    toolsOpen = false;
    if (view !== next) router.checkout(checkoutId, next);
    view = next;
    preferences.rememberCheckout(checkoutId, { view: next });
  }
  function checkoutShortcut(event: KeyboardEvent) {
    if (event.key === 'Escape' && narrow && toolsOpen && !covered && !event.defaultPrevented && !document.querySelector('[role=dialog],.context-menu')) {
      toolsOpen = false;
      return;
    }
    if (!event.altKey || event.code !== 'KeyP' || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.defaultPrevented || event.repeat || event.isComposing || covered ||
        document.querySelector('[role=dialog],.context-menu') ||
        (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]'))) return;
    event.preventDefault();
    void switchPreviousBranch();
  }
  async function showChanges(staged: boolean) {
    const id = checkoutId;
    chooseView('changes');
    await tick();
    if (staged && id === checkoutId) window.dispatchEvent(new CustomEvent('branchwork:review-staged'));
  }
</script>
<svelte:window onkeydown={checkoutShortcut} />
<div class="checkout-app" inert={covered} class:drawer-collapsed={preferences.drawerCollapsed}>
  <TopBar {sidebar} ontoggle={() => {
    if (!narrow && useLayout) preferences.setDrawerCollapsed(!preferences.drawerCollapsed);
    else toolsOpen = !toolsOpen;
  }} {onaction} onswitch={() => onaction('repo-switcher')} onbranch={() => onaction('branch-picker')} />
  <OperationBanners {onaction} />
  <ActivityRail {view} onview={chooseView}>
    {#key checkoutId}
      <CommandBar run={command} diffAvailable={view === 'history' ? !!openSelectedDiff : view === 'changes' && !!openLocalDiff} />
    {/key}
  </ActivityRail>
  <div data-local-dialog>
    <LayoutModal bind:open={layoutOpen} {checkoutId} view={view === 'changes' || view === 'history' ? view : undefined} sidebarVisible={narrow ? !preferences.drawerCollapsed : sidebar} onview={chooseView}/>
  </div>
  <div class="checkout-layout">
    {#if view !== 'history' && sidebar}<ExplorerSidebar {onaction} />{/if}
    <main id="content" class="checkout-main">
      {#if view === 'changes'}{#key checkoutId}<LocalChangesView {onaction} bind:openLocalDiff />{/key}
      {:else if view === 'history'}{#key checkoutId}<HistoryView {sidebar} onfilterapplied={() => toolsOpen = false} bind:openSelectedDiff {onaction} {ondiff} />{/key}
      {:else if view === 'recovery'}{#key checkoutId}<RecoveryPanel {onaction} />{/key}
      {:else if view === 'remotes'}{#key checkoutId}<RemotesPanel onstale={(remote) => onaction(`stale-tracking:${remote}`)} />{/key}
      {:else if view === 'worktrees'}{#key checkoutId}<WorktreesPanel oncheckout={(id) => router.checkout(id)} />{/key}
      {:else if view === 'backups'}{#key checkoutId}<BackupsPanel onrestore={(id) => onaction(`reset:${id}`)} onopencommit={(id) => onaction(`show-commit:${id}`)} />{/key}
      {:else}{#key `${checkoutId}:${view}`}<DivergencePanel initialSide={view === 'incoming' ? 'right' : 'left'}
        oncommit={(id) => onaction(`show-commit:${id}`)} onsync={() => onaction('network:sync')} onsettings={() => chooseView('remotes')} />{/key}{/if}
    </main>
  </div>
  <StatusBar {onaction} onchanges={showChanges} />
</div>
