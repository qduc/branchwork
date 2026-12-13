<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { lastPinnedDiffTab } from '../../stores/diffTabs.svelte';
  import { Filter, RefreshCw, Pin } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import ExplorerSidebar from '../checkout/ExplorerSidebar.svelte';
  import { router } from '../../stores/router.svelte';
  import { rememberInspector, rememberLog, savedInspector, savedLog, type InspectorState, type LogState } from '../../stores/historySession';
  import type { CommitRow } from '../../types/git';
  import { preferences } from '../../stores/preferences.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import PaginationBar from '../../components/ui/PaginationBar.svelte';
  import SplitPanes from '../../components/ui/SplitPanes.svelte';
  import CommitTable from './CommitTable.svelte';
  import CommitInspector from './CommitInspector.svelte';
  import HistoryFilterBar from './HistoryFilterBar.svelte';
  let { sidebar = !preferences.drawerCollapsed, onfilterapplied, openSelectedDiff = $bindable(), onaction, ondiff }: { sidebar?: boolean; onfilterapplied?: () => void; openSelectedDiff?: () => void; onaction: (action: string) => void; ondiff: (id: string, path: string, parent?: string, oldPath?: string, pin?: boolean) => void } = $props();
  let query = $state('');
  const pinned = $derived(lastPinnedDiffTab(checkoutStore.id));
  let tablePane: HTMLDivElement;
  let filtersOpen = $state(false);
  let filters = $state<Record<string, string>>({});
  let locateOpen = $state(false);
  let locate = $state('');
  let request = 0;
  let pending = false;
  let owner = '';
  let inspectorVersion = $state(0);

  function snapshot(): LogState {
    const commitId = checkoutStore.activeCommit?.id ?? null;
    return {
      filters: { ...filters, q: query },
      page: checkoutStore.historyPage,
      cursor: checkoutStore.historyCursor,
      commitId,
      scrollTop: tablePane?.scrollTop ?? 0,
      scrollLeft: tablePane?.scrollLeft ?? 0,
      inspector: commitId ? savedInspector(owner, commitId) : undefined
    };
  }

  function save(state = snapshot()) {
    if (!owner || owner !== checkoutStore.id) return;
    rememberLog(owner, state);
    router.rememberLog(owner, state);
  }

  async function read(scope?: Record<string, string>, page?: number, target?: string, restore?: LogState) {
    const token = ++request;
    pending = true;
    const loaded = await checkoutStore.loadHistory(scope, page, target, restore);
    await tick();
    if (token !== request || owner !== checkoutStore.id) return;
    if (loaded && tablePane) {
      if (restore) {
        tablePane.scrollTop = restore.scrollTop;
        tablePane.scrollLeft = restore.scrollLeft;
      } else if (target) {
        tablePane.querySelector('.commit-row.selected')?.scrollIntoView?.({ block: 'nearest' });
      } else {
        tablePane.scrollTop = 0;
      }
    }
    pending = false;
    if (loaded && !checkoutStore.historyError) save();
  }

  function load(search = query) {
    query = search;
    const state: LogState = { filters: { ...filters, q: search }, page: 1, scrollTop: 0, scrollLeft: 0 };
    save(state);
    return read(state.filters, state.page);
  }

  function select(commit: CommitRow) {
    if (pending || checkoutStore.historyLoading || commit.id === checkoutStore.activeCommit?.id) return;
    save();
    checkoutStore.selectCommit(commit);
    const state = snapshot();
    router.logSelection(owner, state);
    save(state);
  }

  function inspectorChanged(id: string, state: InspectorState, record: boolean) {
    if (owner !== checkoutStore.id || id !== checkoutStore.activeCommit?.id) return;
    if (record) save();
    rememberInspector(owner, id, state);
    if (!pending) {
      const log = snapshot();
      if (record) router.logSelection(owner, log);
      save(log);
    }
  }

  function findCommit(id: string) {
    if (id) router.showCommit(owner, id, filters.branch, true);
  }

  $effect(() => {
    const checkout = checkoutStore.id;
    router.historyRestoration;
    if (!checkout) return;
    untrack(() => {
      const sameView = owner === checkout;
      owner = checkout;
      const destination = router.historyDestination;
      const target = destination?.checkoutId === checkout ? destination : undefined;
      if (target && 'commitId' in target) {
        query = '';
        filters = target.keepScope ? filters : target.branch ? { branch: target.branch } : {};
        void read(filters, 1, target.commitId);
      } else {
        const state = target && 'log' in target ? target.log : savedLog(checkout);
        const { q = '', ...scope } = state?.filters ?? {};
        query = q;
        filters = scope;
        const commitId = state?.commitId;
        const restoreInspector = commitId && state?.inspector !== savedInspector(checkout, commitId);
        if (commitId && restoreInspector) rememberInspector(checkout, commitId, state?.inspector);
        if (sameView && state && !pending && checkoutStore.restoreHistorySelection({ ...scope, q }, state.page, state.commitId)) {
          if (restoreInspector) inspectorVersion++;
          if (tablePane) {
            tablePane.scrollTop = state.scrollTop;
            tablePane.scrollLeft = state.scrollLeft;
            if (document.activeElement?.matches('.commit-row') && tablePane.contains(document.activeElement)) {
              void tick().then(() => tablePane?.querySelector<HTMLButtonElement>('.commit-row.selected')?.focus({ preventScroll: true }));
            }
          }
          save(state);
        } else {
          void read({ ...scope, q }, state?.page ?? 1, undefined, state);
        }
      }
    });
  });

  onDestroy(() => {
    request++;
    if (owner === checkoutStore.id) checkoutStore.cancelHistory();
  });
</script>
{#if sidebar}
  <ExplorerSidebar {onaction} branch={filters.branch} onfilter={(branch) => {
    filters = { ...filters, branch };
    void load();
    onfilterapplied?.();
  }} />
{/if}
<section class="view history-view">
  <SplitPanes storageKey="history" ratio={0.70} horizontal>
    {#snippet first()}
      <div class="log-pane">
        <header class="pane-header">
          <SearchInput bind:value={query} shortcut="/" label="Search history" placeholder="Search commits  (/)" oninput={load} onkeydown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'Enter') {
              event.preventDefault();
              tablePane.querySelector<HTMLButtonElement>('.commit-row.selected')?.focus();
            }
          }} />
          <select class="scope" class:filtered={!!filters.branch} title={filters.branch ? `Log filtered to ${filters.branch} · Checkout unchanged` : 'All branches'} aria-label="Filter log by branch" value={filters.branch || ''} onchange={(event) => {
            filters = { ...filters, branch: event.currentTarget.value };
            void load();
          }}>
            <option value="">All branches</option>
            {#if filters.branch && !checkoutStore.branches.includes(filters.branch)}<option value={filters.branch}>{filters.branch}</option>{/if}
            {#each checkoutStore.branches as branch}<option value={branch}>{branch}</option>{/each}
          </select>
          {#if pinned}
            {@const tab = pinned}
            <IconButton label="Reopen pinned diffs" onclick={() => ondiff(tab.id, tab.file, tab.parent, tab.oldPath, true)}><Pin size={15}/></IconButton>
          {/if}
          <IconButton label="Toggle history filters" active={filtersOpen || Object.values(filters).some(Boolean)} onclick={() => filtersOpen = !filtersOpen}><Filter size={15} /></IconButton>
          <IconButton label="Refresh history" onclick={() => load()}><RefreshCw size={15} /></IconButton>
        </header>
        {#if filtersOpen}<HistoryFilterBar value={filters} branches={checkoutStore.branches} onapply={(value) => { filters = value; void load(); }} />{/if}
        <div class="history-table-pane" bind:this={tablePane} inert={checkoutStore.historyLoading} onscroll={() => { if (!pending && !checkoutStore.historyLoading) save(); }}>
          <CommitTable rows={checkoutStore.history?.rows ?? []} selected={checkoutStore.activeCommit?.id} head={checkoutStore.status?.head} onselect={select} {onaction} />
          {#if !checkoutStore.historyLoading && !checkoutStore.history?.rows.length && !checkoutStore.historyError}<p class="empty-inline">No commits in this view</p>{/if}
        </div>
      </div>
    {/snippet}
    {#snippet second()}
      {#key `${checkoutStore.activeCommit?.id ?? ''}:${inspectorVersion}`}
        <CommitInspector bind:openSelectedDiff checkoutId={checkoutStore.id} commit={checkoutStore.activeCommit} onstate={inspectorChanged} {onaction} {ondiff} />
      {/key}
    {/snippet}
  </SplitPanes>
  {#if checkoutStore.historyError}<p class="empty-inline" role="alert">{checkoutStore.historyError}</p>{/if}
  {#if locateOpen}
    <form class="history-filters" onsubmit={(event) => { event.preventDefault(); findCommit(locate.trim()); }}>
      <label>Full commit ID<input bind:value={locate} required /></label>
      <button type="submit" disabled={checkoutStore.historyLoading || Boolean(query.trim()) || !locate.trim()}>Find commit</button>
    </form>
  {/if}
  <div class="history-toolbar">
    {#if checkoutStore.historyPage === 1 && !checkoutStore.history?.nextCursor}
      {@const count = checkoutStore.history?.rows.length ?? 0}
      <span class="log-count">{checkoutStore.historyLoading ? 'Loading history…' : count + (count === 1 ? ' commit' : ' commits')}</span>
    {:else}
    <PaginationBar page={checkoutStore.historyPage} status={checkoutStore.historyLoading ? 'Loading history…' : `Page ${checkoutStore.historyPage} · ${checkoutStore.history?.rows.length ?? 0} commits`}
      previous={!checkoutStore.historyLoading && checkoutStore.historyPage > 1} next={!checkoutStore.historyLoading && Boolean(checkoutStore.history?.nextCursor)}
      onprevious={() => read(undefined, checkoutStore.historyPage - 1)}
      onnext={() => read(undefined, checkoutStore.historyPage + 1)}
      onpage={query.trim() ? undefined : (page) => { if (Number.isSafeInteger(page) && page >= 1) void read(undefined, page); }} />
    {/if}
    <button onclick={() => locateOpen = !locateOpen} disabled={Boolean(query.trim())} aria-expanded={locateOpen}>Locate commit</button>
    <button onclick={() => onaction('batch')}>Batch actions</button>
  </div>
</section>
