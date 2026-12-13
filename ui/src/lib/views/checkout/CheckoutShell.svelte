<script lang="ts">
  import type { OpenCommitDiff } from '../../stores/diffTabs.svelte';
  import CommandBar from './CommandBar.svelte';
  import type { CommandId } from './commands';
  import LayoutModal from '../../modals/LayoutModal.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import StatusBar from './StatusBar.svelte';
  import { observeBranch, switchPreviousBranch } from './branchSidebar.svelte';
  import { defaultView, router, type CheckoutView } from '../../stores/router.svelte';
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
  let { covered, checkoutId, initialView, onaction, ondiff }: { covered: boolean; checkoutId: string; initialView?: CheckoutView; onaction: (action: string) => void; ondiff: OpenCommitDiff } = $props();
  const view = $derived(initialView ?? defaultView(checkoutId));
  let layoutOpen = $state(false);
  let openLocalDiff = $state<() => void>();
  let openSelectedDiff = $state<() => void>();
  const useLayout = $derived(view === 'history' || preferences.hasActiveLayout);
  const smallWindow = window.matchMedia('(max-width: 880px)');
  let narrow = $state(smallWindow.matches);
  const sidebar = $derived(!narrow && useLayout ? !preferences.drawerCollapsed : toolsOpen);
  async function toggleSidebar() {
    if (!narrow && useLayout) preferences.setDrawerCollapsed(!preferences.drawerCollapsed);
    else toolsOpen = !toolsOpen;
    if (narrow && toolsOpen) {
      await tick();
      document.querySelector<HTMLInputElement>('.explorer-sidebar .branch-search input')?.focus();
    }
  }
  function dismissDrawer(event: PointerEvent | FocusEvent) {
    if (!narrow || !toolsOpen || covered || !(event.target instanceof Element)) return;
    if (!event.target.closest('.explorer-sidebar, #toggleSidebar, .modal-layer, .context-menu')) toolsOpen = false;
  }
  // A space typed after switching back to a draft must not stage a file.
  // Only remember editing focus during a direct round trip between checkouts.
  const editing = new Map<string, 'search' | { draft: string }>();
  function trackEditor(event: FocusEvent) {
    if (covered || !(event.target instanceof HTMLElement) || !event.target.closest('#content')) return;
    if (event.target.matches('#msg')) editing.set(checkoutId, { draft: checkoutStore.draftKey });
    else if (event.target.matches('input[aria-keyshortcuts="/"]')) editing.set(checkoutId, 'search');
    else editing.delete(checkoutId);
  }
  async function command(id: CommandId) {
    if (id === 'layout') layoutOpen = true;
    else if (id === 'previous-branch') void switchPreviousBranch();
    else if (id === 'history' || id === 'changes') chooseView(id);
    else if (id === 'workspace') router.workspace();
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
  let entering = $state(false);
  $effect.pre(() => {
    const id = checkoutId;
    const target = view;
    toolsOpen = false;
    entering = target === 'history' || target === 'changes';
    // Navigation from a command, context menu or Back has the same lifetime
    // as a click on the view bar. Don't save a view for the previous checkout.
    untrack(() => {
      if (target !== defaultView(id)) {
        editing.delete(id);
        preferences.rememberCheckout(id, { view: target });
      }
    });
  });
  $effect(() => {
    if (!entering || checkoutStore.id !== checkoutId) return;
    const log = view === 'history';
    if (!checkoutStore.status || (log ? !checkoutStore.history || checkoutStore.historyLoading
      : !checkoutStore.selectedFile && !checkoutStore.busy && !checkoutStore.staging &&
        document.querySelector('.changed-file:not([data-conflict="true"])'))) return;
    entering = false;
    // Let the next arrow key continue from the selection after Ctrl+K. A
    // user who has already focused another control keeps the keyboard.
    if (covered || (document.activeElement !== document.body &&
      !document.activeElement?.matches('#historyNav, #changesNav'))) return;
    const field = editing.get(checkoutId);
    const search = document.querySelector<HTMLElement>('#content input[aria-keyshortcuts="/"]');
    const input = field === 'search' ? search : field?.draft === checkoutStore.draftKey
      ? document.querySelector<HTMLElement>('#msg:enabled') : null;
    const selected = log ? '.commit-row.selected, .history-view .clear-all' : '.changed-file.selected';
    const next = input ?? document.querySelector<HTMLElement>(selected) ?? search;
    next?.focus({ preventScroll: true });
  });
  $effect.pre(() => {
    if (checkoutStore.id !== checkoutId) {
      layoutOpen = false;
      checkoutStore.configure(checkoutId);
    }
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
  }
  function checkoutShortcut(event: KeyboardEvent) {
    if (checkoutStore.error) return;
    if (event.key === 'Escape' && narrow && toolsOpen && !covered && !event.isComposing && !event.defaultPrevented && !document.querySelector('[role=dialog],.context-menu')) {
      event.preventDefault();
      toolsOpen = false;
      document.getElementById('toggleSidebar')?.focus();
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
<svelte:window onkeydown={checkoutShortcut} onpointerdown={dismissDrawer} onfocusin={event => {
  dismissDrawer(event);
  trackEditor(event);
}} />
<div class="checkout-app" inert={covered} class:drawer-collapsed={preferences.drawerCollapsed}>
  <TopBar {sidebar} ontoggle={toggleSidebar} {onaction} onswitch={() => onaction('repo-switcher')} onbranch={() => onaction('branch-picker')} />
  <OperationBanners {onaction} />
  {#if !checkoutStore.error || checkoutStore.status}
    <div class="checkout-surface" inert={!!checkoutStore.error}>
      <ActivityRail {view} onview={chooseView}>
        {#key checkoutId}
          <CommandBar run={command} searchAvailable={view === 'history' || view === 'changes'}
            diffAvailable={view === 'history' ? !!openSelectedDiff : view === 'changes' && !!openLocalDiff} />
        {/key}
      </ActivityRail>
      <LayoutModal bind:open={layoutOpen} {checkoutId} {narrow} view={view === 'changes' || view === 'history' ? view : undefined} sidebarVisible={narrow ? !preferences.drawerCollapsed : sidebar} onview={chooseView}/>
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
  {/if}
</div>

<style>
  .checkout-surface { display:contents }
  .checkout-surface[inert] > :global(*) { opacity:.65 }
</style>
