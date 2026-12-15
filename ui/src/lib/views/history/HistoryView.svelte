<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { lastPinnedDiffTab, type OpenCommitDiff } from '../../stores/diffTabs.svelte';
  import { Filter, RefreshCw, Pin, X } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { provideBranchInfo } from '../checkout/branchInfo.svelte';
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
  let { sidebar = !preferences.drawerCollapsed, onfilterapplied, openSelectedDiff = $bindable(), onaction, ondiff }: { sidebar?: boolean; onfilterapplied?: () => void; openSelectedDiff?: () => void; onaction: (action: string) => void; ondiff: OpenCommitDiff } = $props();
  provideBranchInfo();
  let query = $state('');
  const pinned = $derived(lastPinnedDiffTab(checkoutStore.id));
  let tablePane: HTMLDivElement;
  let filterTrigger = $state<HTMLButtonElement>();
  let filters = $state<Record<string, string>>({});
  let locateOpen = $state(false);
  let locate = $state('');
  let locateInput = $state<HTMLInputElement>();
  let locateToggle: HTMLButtonElement;
  let focusAfterRead: Element | null = null;
  let request = 0;
  let pending = $state(false);
  let inspector = $state<ReturnType<typeof CommitInspector>>();
  let owner = '';
  let inspectorVersion = $state(0);
  let batch = $state<string[]>();
  const visibleIds = $derived(checkoutStore.history?.rows.map(row => row.id) ?? []);
  const hiddenCount = $derived(batch?.filter(id => !visibleIds.includes(id)).length ?? 0);
  const pageFits = $derived(visibleIds.length > 0 && visibleIds.length + hiddenCount <= 50);
  let anchor: string | undefined;
  let overLimit = $state(false);
  const currentRef = $derived(checkoutStore.status?.currentRef);
  $effect(() => {
    checkoutStore.id;
    currentRef;
    batch = undefined;
  });

  $effect(() => {
    void checkoutStore.history;
    anchor = undefined;
    overLimit = false;
  });

  function addToBatch(ids: string[]) {
    const next = [...new Set([...(batch ?? []), ...ids])];
    overLimit = next.length > 50;
    if (overLimit) { batch ??= []; return; }
    batch = next;
  }

  function toggleCommit(id: string, range = false) {
    const first = anchor ? visibleIds.indexOf(anchor) : -1;
    const last = visibleIds.indexOf(id);
    if (last < 0) return;
    if (range && first >= 0) {
      addToBatch(visibleIds.slice(Math.min(first, last), Math.max(first, last) + 1));
    } else if (batch?.includes(id)) {
      overLimit = false;
      batch = batch.filter(oid => oid !== id);
      anchor = undefined;
    } else if (!batch || batch.length < 50) {
      anchor = id;
      addToBatch([id]);
    }
  }

  const additionalFilters = $derived([
    ['author', filters.author && `Author · ${filters.author}`],
    ['path', filters.path && `Path · ${filters.path}`],
    ['since', filters.since && `Since ${filters.since}`],
    ['until', filters.until && `Until ${filters.until}`],
    ['merges', filters.merges && (filters.merges === 'only' ? 'Merges only' : 'Exclude merges')],
    ['firstParent', filters.firstParent && 'First parent only'],
  ].filter(([, label]) => label));
  const filtered = $derived(!!(query.trim() || filters.branch || additionalFilters.length));
  const unborn = $derived(checkoutStore.status?.head === '' && !checkoutStore.history?.rows.length && !filtered);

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

  function focusCommit() {
    tablePane?.querySelector<HTMLElement>('.commit-row.selected, .commit-row[tabindex="0"]')?.focus();
  }

  async function read({ scope, page = 1, target, restore, jump, focus = false }: {
    scope?: Record<string, string>; page?: number; target?: string; restore?: LogState; jump?: 'first' | 'last'; focus?: boolean;
  }) {
    const token = ++request;
    pending = true;
    focusAfterRead = focus || jump || target || tablePane?.contains(document.activeElement) ? document.activeElement : null;
    const loaded = await checkoutStore.loadHistory(scope, page, target, restore);
    if (token !== request || owner !== checkoutStore.id) return;
    if (loaded && jump === 'last') {
      const last = checkoutStore.history?.rows.at(-1);
      if (last) checkoutStore.selectCommit(last);
    }
    await tick();
    if (token !== request || owner !== checkoutStore.id) return;
    pending = false;
    if (!tablePane) return;
    if (!loaded) {
      if (document.activeElement === document.body && focusAfterRead) focusCommit();
      return;
    }
    if (restore) {
      tablePane.scrollTop = restore.scrollTop;
      tablePane.scrollLeft = restore.scrollLeft;
    } else if (!target) tablePane.scrollTop = 0;
    if (target || jump || (restore && restore.page !== checkoutStore.historyPage)) {
      tablePane.querySelector('.commit-row.selected')?.scrollIntoView?.({ block: 'nearest' });
    }
    if (focusAfterRead && (focusAfterRead === document.activeElement || document.activeElement === document.body)) {
      focusCommit();
    }
    if (target) locateOpen = false;
    if (jump) router.logSelection(owner, snapshot());
    if (!checkoutStore.historyError) save();
  }

  function load(search = query, record = false) {
    query = search;
    locateOpen = false;
    const state: LogState = { filters: { ...filters, q: search }, page: 1, scrollTop: 0, scrollLeft: 0 };
    if (record) router.logSelection(owner, state);
    save(state);
    return read({ scope: state.filters, focus: record });
  }

  function cancelFilters() {
    filterTrigger?.focus();
    filterTrigger = undefined;
  }

  function applyFilters(value: Record<string, string>, search = query) {
    filters = value;
    filterTrigger = undefined;
    void load(search, true);
  }

  function goToPage(page: number, jump: 'first' | 'last' = 'first') {
    if (!Number.isSafeInteger(page) || page < 1 || page === checkoutStore.historyPage || checkoutStore.historyLoading) return;
    void read({ page, jump });
  }

  function refresh() {
    if (!checkoutStore.history) return load();
    const restore = snapshot();
    // An empty result can gain a first commit on refresh.
    if (!restore.commitId) delete restore.commitId;
    return read({ scope: restore.filters, page: restore.page, restore, focus: true });
  }

  async function toggleLocate() {
    locateOpen = !locateOpen;
    await tick();
    if (locateOpen) { locateInput?.focus(); locateInput?.select(); }
    else locateToggle.focus();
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
        void read({ scope: filters, target: target.commitId });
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
            if (document.activeElement?.matches('.commit-files [data-path]')) {
              void tick().then(() => state.inspector?.path ? inspector?.focusFiles() : focusCommit());
            } else if (document.activeElement?.matches('.commit-row') && tablePane.contains(document.activeElement)) {
              void tick().then(() => tablePane?.querySelector<HTMLElement>('.commit-row.selected')?.focus({ preventScroll: true }));
            }
          }
          save(state);
        } else {
          void read({ scope: { ...scope, q }, page: state?.page, restore: state });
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
    applyFilters({ ...filters, branch });
    onfilterapplied?.();
  }} />
{/if}
<section class="view history-view">
  <SplitPanes storageKey="history" ratio={0.70} horizontal>
    {#snippet first()}
      <div class="log-pane">
        <header class="pane-header">
          <SearchInput bind:value={query} shortcut="/" label="Search history" placeholder="Search commits, authors, refs or SHA  (/)" oninput={load} onkeydown={(event) => {
            if (event.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'Enter') {
              event.preventDefault();
              if (pending) focusAfterRead = event.currentTarget as HTMLInputElement;
              else focusCommit();
            } else if (event.key === 'Escape' && query) {
              event.preventDefault();
              void load('');
            }
          }} />
          {#if query}<IconButton label="Clear history search" size="sm" onclick={() => load('')}><X size={14} /></IconButton>{/if}
          <select class="scope" class:filtered={!!filters.branch} title={filters.branch ? `Log filtered to ${filters.branch} · Checkout unchanged` : 'All branches'} aria-label="Filter log by branch" value={filters.branch || ''} onchange={(event) => {
            applyFilters({ ...filters, branch: event.currentTarget.value });
          }}>
            <option value="">All branches</option>
            {#if filters.branch && !checkoutStore.branches.includes(filters.branch)}<option value={filters.branch}>{filters.branch}</option>{/if}
            {#each checkoutStore.branches as branch}<option value={branch}>{branch}</option>{/each}
          </select>
          {#if pinned}
            {@const tab = pinned}
            <IconButton label="Reopen pinned diffs" onclick={() => ondiff(tab, 'resume')}><Pin size={15}/></IconButton>
          {/if}
          <IconButton label="Toggle history filters" expanded={!!filterTrigger} active={!!filterTrigger || !!additionalFilters.length}
            onclick={event => {
              if (filterTrigger) cancelFilters();
              else filterTrigger = event.currentTarget as HTMLButtonElement;
            }}><Filter size={15} /></IconButton>
          <IconButton label="Refresh history" disabled={checkoutStore.historyLoading} onclick={refresh}><RefreshCw size={15} /></IconButton>
        </header>
        {#if filterTrigger}
          <HistoryFilterBar value={filters} branches={checkoutStore.branches} onapply={applyFilters} oncancel={cancelFilters} />
        {:else if additionalFilters.length}
          <div class="applied-filters" role="group" aria-label="Applied history filters">
            {#each additionalFilters as [key, label] (key)}
              <button title={label} aria-label={`Remove ${label}`} onclick={() => applyFilters({ ...filters, [key]: '' })}>
                <span>{label}</span><X size={12} />
              </button>
            {/each}
          </div>
        {/if}
        <div class="history-table-pane" bind:this={tablePane} aria-busy={checkoutStore.historyLoading} inert={pending && checkoutStore.historyLoading} onscroll={() => { if (!pending && !checkoutStore.historyLoading) save(); }}>
          <CommitTable rows={checkoutStore.history?.rows ?? []} selected={checkoutStore.activeCommit?.id} head={checkoutStore.status?.head} onselect={select} {onaction} onfiles={() => inspector?.focusFiles()}
            {batch} onbatch={toggleCommit} onpage={() => addToBatch(visibleIds)}
            onauthor={author => applyFilters({ ...filters, author })}
            onboundary={step => {
              if (step === -1 || checkoutStore.history?.nextCursor) goToPage(checkoutStore.historyPage + step, step === -1 ? 'last' : 'first');
            }} />
          {#if !checkoutStore.history?.rows.length}
            {#if checkoutStore.historyLoading}<p class="empty-inline" role="status">Loading history…</p>
            {:else if !checkoutStore.historyError}
              <div class="empty-inline" role="status">
                {#if filtered}
                  No commits match these filters.
                  <button class="clear-all" onclick={() => applyFilters({}, '')}>Clear all filters</button>
                {:else if unborn}
                  No commits yet on {checkoutStore.status?.branch}.
                  <button class="clear-all" onclick={() => router.checkout(checkoutStore.id, 'changes')}>Open Local Changes</button>
                {:else}No commits in this view{/if}
              </div>
            {/if}
          {/if}
        </div>
      </div>
    {/snippet}
    {#snippet second()}
      {#if unborn && !checkoutStore.historyLoading && !checkoutStore.historyError}
        <p class="empty-inline">
          {#if !checkoutStore.status?.changedCount}Add files to this checkout, then open Local Changes.
          {:else if checkoutStore.status.stagedCount}Your staged files are ready for a commit message in Local Changes.
          {:else}Stage the files you want to include in your first commit in Local Changes.{/if}
        </p>
      {:else}
      {#key `${checkoutStore.activeCommit?.id ?? ''}:${inspectorVersion}`}
        <CommitInspector bind:this={inspector} busy={pending && checkoutStore.historyLoading} bind:openSelectedDiff checkoutId={checkoutStore.id} commit={checkoutStore.activeCommit} onstate={inspectorChanged} {onaction} {ondiff}
          onauthor={author => applyFilters({ ...filters, author })} onpath={path => applyFilters({ ...filters, path })} />
      {/key}
      {/if}
    {/snippet}
  </SplitPanes>
  {#if checkoutStore.historyError}<p class="empty-inline" role="alert">{checkoutStore.historyError}</p>{/if}
  {#if locateOpen}
    <form class="locate-form" onsubmit={(event) => { event.preventDefault(); findCommit(locate.trim()); }}>
      <label>Full commit ID<input bind:this={locateInput} bind:value={locate} required onkeydown={event => {
        if (event.key === 'Escape') { event.preventDefault(); void toggleLocate(); }
      }} /></label>
      <button type="submit" disabled={checkoutStore.historyLoading || Boolean(query.trim()) || !locate.trim()}>Find commit</button>
    </form>
  {/if}
  {#if batch}
    <div class="history-toolbar batch-tools">
      <span class="batch-count" role="status">{batch.length} selected{#if hiddenCount}{' · '}includes {hiddenCount} hidden{/if}{#if batch.length === 50}{' · '}limit reached{/if}</span>
      {#if overLimit}
        <span class="attention" role="alert">Up to 50 commits. Shift+click or Shift+Enter adds a range.</span>
      {/if}
      {#if hiddenCount}
        <button onclick={() => { batch = batch?.filter(id => visibleIds.includes(id)); overLimit = false; focusCommit(); }}>Deselect hidden</button>
      {/if}
      <button disabled={!pageFits || batch.length - hiddenCount === visibleIds.length}
        title={pageFits ? 'Add every commit on this page' : 'Select up to 50 commits. Shift+click or Shift+Enter adds a range.'}
        onclick={() => addToBatch(visibleIds)}>Select page</button>
    </div>
  {/if}
  <div class="history-toolbar">
    {#if checkoutStore.historyPage === 1 && !checkoutStore.history?.nextCursor}
      {@const count = checkoutStore.history?.rows.length ?? 0}
      <span class="log-count">{checkoutStore.historyLoading ? 'Loading history…' : count + (count === 1 ? ' commit' : ' commits')}</span>
    {:else}
    <PaginationBar page={checkoutStore.historyPage} status={checkoutStore.historyLoading ? 'Loading history…' : `Page ${checkoutStore.historyPage} · ${checkoutStore.history?.rows.length ?? 0} commits`}
      previous={!checkoutStore.historyLoading && checkoutStore.historyPage > 1} next={!checkoutStore.historyLoading && Boolean(checkoutStore.history?.nextCursor)}
      onprevious={() => goToPage(checkoutStore.historyPage - 1)}
      onnext={() => goToPage(checkoutStore.historyPage + 1)}
      onpage={query.trim() ? undefined : goToPage} />
    {/if}
    <button bind:this={locateToggle} onclick={toggleLocate} disabled={Boolean(query.trim())} title={query.trim() ? 'Clear the text search to locate a commit' : 'Jump to a full commit ID'} aria-expanded={locateOpen}>Locate commit</button>
    <button aria-pressed={!!batch} title="Use Space to check a commit, Shift+click or Shift+Enter to add a range"
      onclick={() => { anchor = undefined; overLimit = false; batch = batch ? undefined : []; focusCommit(); }}>{batch ? 'Clear selection' : 'Select commits'}</button>
    <button disabled={batch?.length === 0} onclick={() => onaction(batch ? `batch:${batch.join(',')}` : 'batch')}>Batch actions</button>
  </div>
</section>

<style>
  .batch-tools { font-size: 12px; row-gap: 5px; }
  .batch-count { color: var(--color-muted); margin-right: auto; }
  .batch-tools > button:enabled { color: var(--color-accent); }
  .applied-filters, .locate-form, .locate-form label, .applied-filters button {
    display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px;
  }
  .applied-filters, .locate-form { flex: none; padding: 5px 8px; overflow-x: auto; border-bottom: 1px solid var(--color-line); }
  .applied-filters button { min-width: min-content; padding: 2px 5px; border-radius: 3px; background: var(--color-raised); }
  .applied-filters button span { max-width: 28ch; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .applied-filters button:hover { background: var(--color-selection); }
  .clear-all, .locate-form button { color: var(--color-accent); }
  .clear-all { margin-inline-start: 6px; }
  .locate-form label { white-space: nowrap; }
  .locate-form input { min-width: 0; width: 44ch; font: 12px var(--font-mono); }
  .locate-form button { flex: none; }
</style>
