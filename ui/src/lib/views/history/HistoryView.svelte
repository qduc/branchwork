<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { Filter, RefreshCw } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import PaneHeader from '../../components/ui/PaneHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import PaginationBar from '../../components/ui/PaginationBar.svelte';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import CommitTable from './CommitTable.svelte';
  import CommitInspector from './CommitInspector.svelte';
  import HistoryFilterBar from './HistoryFilterBar.svelte';
  let { onaction, ondiff, historyTarget, onlocated }: { onaction: (action: string) => void; ondiff: (id: string, path: string, parent?: string, oldPath?: string) => void; historyTarget: { id: string; branch?: string } | null; onlocated: () => void } = $props();
  let query = $state('');
  let filtersOpen = $state(false);
  let filters = $state<Record<string, string>>({});
  let locateOpen = $state(false);
  let locate = $state('');
  let loaded = false;
  function load(search = query) {
    return checkoutStore.loadHistory({ q: search, ...filters });
  }
  $effect(() => {
    if (!checkoutStore.id) return;
    const target = historyTarget;
    untrack(() => {
      if (target) {
        loaded = true;
        query = '';
        filters = target.branch ? { branch: target.branch } : {};
        void checkoutStore.loadHistory(filters, 1, target.id);
        onlocated();
      } else if (!loaded) {
        loaded = true;
        void load();
      }
    });
  });
  onDestroy(() => checkoutStore.cancelHistory());
</script>
<section class="view history-view">
  <PaneHeader title="History" count={checkoutStore.history?.rows.length}>
    {#snippet trailing()}<SearchInput bind:value={query} shortcut="/" label="Search history" oninput={load} /><IconButton label="Toggle history filters" active={filtersOpen} onclick={() => filtersOpen = !filtersOpen}><Filter size={15} /></IconButton><IconButton label="Refresh history" onclick={() => load()}><RefreshCw size={15} /></IconButton>{/snippet}
  </PaneHeader>
  {#if filtersOpen}<HistoryFilterBar value={filters} branches={checkoutStore.branches} onapply={(value) => { filters = value; void load(); }} />{/if}
  <SplitPanes storageKey="history" initial={760} horizontal>
    {#snippet first()}<div class="history-table-pane"><CommitTable rows={checkoutStore.history?.rows ?? []} selected={checkoutStore.activeCommit?.id} onselect={checkoutStore.selectCommit.bind(checkoutStore)} {onaction} /></div>{/snippet}
    {#snippet second()}<CommitInspector checkoutId={checkoutStore.id} commit={checkoutStore.activeCommit} {onaction} {ondiff} />{/snippet}
  </SplitPanes>
  {#if checkoutStore.historyError}<p class="empty-inline" role="alert">{checkoutStore.historyError}</p>{/if}
  {#if locateOpen}
    <form class="history-filters" onsubmit={(event) => { event.preventDefault(); void checkoutStore.loadHistory(undefined, 1, locate.trim()); }}>
      <label>Full commit ID<input bind:value={locate} required /></label>
      <button type="submit" disabled={checkoutStore.historyLoading || Boolean(query.trim()) || !locate.trim()}>Find commit</button>
    </form>
  {/if}
  <div class="history-toolbar">
    <PaginationBar page={checkoutStore.historyPage} status={checkoutStore.historyLoading ? 'Loading history…' : `Page ${checkoutStore.historyPage} · ${checkoutStore.history?.rows.length ?? 0} commits`}
      previous={!checkoutStore.historyLoading && checkoutStore.historyPage > 1} next={!checkoutStore.historyLoading && Boolean(checkoutStore.history?.nextCursor)}
      onprevious={() => checkoutStore.loadHistory(undefined, checkoutStore.historyPage - 1)}
      onnext={() => checkoutStore.loadHistory(undefined, checkoutStore.historyPage + 1)}
      onpage={query.trim() ? undefined : (page) => { if (Number.isSafeInteger(page) && page >= 1) void checkoutStore.loadHistory(undefined, page); }} />
    <button onclick={() => locateOpen = !locateOpen} disabled={Boolean(query.trim())} aria-expanded={locateOpen}>Locate commit</button>
    <button onclick={() => onaction('batch')}>Batch actions</button>
  </div>
</section>
