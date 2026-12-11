<script lang="ts">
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
  let { onaction, ondiff }: { onaction: (action: string) => void; ondiff: (id: string, path?: string) => void } = $props();
  let query = $state('');
  let filtersOpen = $state(false);
  let filters = $state<Record<string, string>>({});
  let cursor: string | null = null;
  let page = $state(1);
  let loadedCheckout = '';
  function load(next: string | null = null) { if (next) cursor = next; else { cursor = null; page = 1; } return checkoutStore.loadHistory({ q: query, cursor: cursor ?? undefined, ...filters }); }
  $effect(() => {
    if (checkoutStore.id && checkoutStore.id !== loadedCheckout) {
      loadedCheckout = checkoutStore.id;
      void load();
    }
  });
</script>
<section class="view history-view">
  <PaneHeader title="History" count={checkoutStore.history?.rows.length}>
    {#snippet trailing()}<SearchInput bind:value={query} shortcut="/" label="Search history" oninput={() => load()} /><IconButton label="Toggle history filters" active={filtersOpen} onclick={() => filtersOpen = !filtersOpen}><Filter size={15} /></IconButton><IconButton label="Refresh history" onclick={() => load()}><RefreshCw size={15} /></IconButton>{/snippet}
  </PaneHeader>
  {#if filtersOpen}<HistoryFilterBar bind:value={filters} onapply={(value) => { filters = value; void load(); }} />{/if}
  <SplitPanes storageKey="history" initial={760} horizontal>
    {#snippet first()}<div class="history-table-pane"><CommitTable rows={checkoutStore.history?.rows ?? []} selected={checkoutStore.activeCommit?.id} onselect={checkoutStore.selectCommit.bind(checkoutStore)} {onaction} />{#if checkoutStore.history?.found === false}<p class="empty-inline">Commit not found.</p>{/if}</div>{/snippet}
    {#snippet second()}<CommitInspector commit={checkoutStore.activeCommit} {onaction} ondiff={(path) => checkoutStore.activeCommit && ondiff(checkoutStore.activeCommit.id, path)} />{/snippet}
  </SplitPanes>
  <div class="history-toolbar"><PaginationBar {page} status={`${checkoutStore.history?.rows.length ?? 0} commits`} previous={Boolean(checkoutStore.history?.previousCursor || page > 1)} next={Boolean(checkoutStore.history?.nextCursor)} onprevious={() => { page = Math.max(1, page - 1); void load(checkoutStore.history?.previousCursor ?? null); }} onnext={() => { page++; void load(checkoutStore.history?.nextCursor ?? null); }} /><button onclick={() => onaction('locate-commit')}>Locate commit</button><button onclick={() => onaction('batch')}>Batch actions</button></div>
</section>
