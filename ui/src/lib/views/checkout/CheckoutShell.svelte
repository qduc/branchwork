<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import type { CheckoutView } from '../../stores/router.svelte';
  import TopBar from './TopBar.svelte';
  import ActivityRail from './ActivityRail.svelte';
  import ExplorerSidebar from './ExplorerSidebar.svelte';
  import OperationBanners from './OperationBanners.svelte';
  import HistoryView from '../history/HistoryView.svelte';
  import LocalChangesView from '../changes/LocalChangesView.svelte';
  import { toasts } from '../../stores/toast.svelte';
  let { checkoutId, initialView, onaction, ondiff, historyTarget, onlocated }: { checkoutId: string; initialView?: CheckoutView; onaction: (action: string) => void; ondiff: (id: string, path: string, parent?: string, oldPath?: string) => void; historyTarget: { id: string; branch?: string } | null; onlocated: () => void } = $props();
  let view = $state<CheckoutView>('history');
  let viewCheckout = '';
  let lastInitialView: CheckoutView | undefined;
  $effect(() => {
    if (viewCheckout !== checkoutId || lastInitialView !== initialView) {
      viewCheckout = checkoutId;
      lastInitialView = initialView;
      view = initialView ?? (preferences.checkoutState[checkoutId] as { view?: CheckoutView } | undefined)?.view ?? 'history';
    }
  });
  $effect.pre(() => {
    if (checkoutStore.id !== checkoutId) checkoutStore.configure(checkoutId);
  });
  $effect(() => {
    if (historyTarget) untrack(() => chooseView('history'));
  });
  if (window.matchMedia('(max-width: 880px)').matches && localStorage.getItem('branchwork.drawer-collapsed') === null) {
    preferences.drawerCollapsed = true;
  }
  onMount(() => {
    void workspaceStore.load();
    return () => checkoutStore.dispose();
  });
  function chooseView(next: CheckoutView) {
    view = next;
    preferences.rememberCheckout(checkoutId, { view: next });
    if (next === 'outgoing' || next === 'incoming' || next === 'remotes') onaction(`network:${next}`);
  }
</script>
<div class="checkout-app" class:drawer-collapsed={preferences.drawerCollapsed}>
  <TopBar {onaction} onswitch={() => onaction('repo-switcher')} onbranch={() => onaction('branch-picker')} />
  <OperationBanners {onaction} />
  <div class="checkout-layout">
    <ActivityRail {view} onview={chooseView} {onaction} />
    {#if !preferences.drawerCollapsed}<ExplorerSidebar {onaction} />{/if}
    <main id="content" class="checkout-main">
      {#if view === 'changes'}<LocalChangesView {onaction} />
      {:else if view === 'history'}{#key checkoutId}<HistoryView {onaction} {ondiff} {historyTarget} {onlocated} />{/key}
      {:else if view === 'recovery'}<OperationBanners {onaction} /><div class="empty-state"><h3>Recovery</h3><p>Review the interrupted operation and choose whether to continue, skip, or abort.</p><button onclick={() => onaction('recovery')}>Open recovery review</button></div>
      {:else}<div class="empty-state"><h3>{view[0].toUpperCase() + view.slice(1)}</h3><p>Review repository synchronization details and available network actions.</p><button onclick={() => onaction(`network:${view}`)}>Open {view}</button></div>{/if}
    </main>
  </div>
</div>
