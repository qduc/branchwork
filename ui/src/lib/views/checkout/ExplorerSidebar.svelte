<script lang="ts">
  import { tick } from 'svelte';
  import { copyText } from '../../clipboard';
  import { GitBranch, GitFork, HardDrive, Plus, Network, FolderGit2, Settings2, ListFilter, Star, LogIn, FolderTree, Undo2, GitCompareArrows } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { router } from '../../stores/router.svelte';
  import { branchActions } from '../../git/branchActions';
  import { repositoryLocationActions } from '../../git/repositoryActions';
  import { BranchworkClient } from '../../api/client';
  import type { BranchTarget } from '../../types/git';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import BranchSection from './BranchSection.svelte';
  import SidebarTags from './SidebarTags.svelte';
  import SidebarStashes from './SidebarStashes.svelte';
  import {
    branchSidebarSettings, updateBranchSidebar, groupBranchPaths, previousBranch, switchPreviousBranch, switchSidebarBranch,
    type BranchSidebarSettings, type BranchNode,
  } from './branchSidebar.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  let { onaction, branch = '', onfilter }: {
    onaction: (action: string) => void;
    branch?: string;
    onfilter?: (value: string) => void;
  } = $props();
  const forkId = $props.id();
  // The controls are hidden until hover or focus. Keep the active row's
  // controls mounted when focus moves between its buttons.
  class RowTools {
    hovered = $state(false);
    focused = $state(false);
  }
  let search = $state('');
  let searchBox = $state<HTMLDivElement>();
  let configuring = $state(false);
  let settingsPanel = $state<HTMLDivElement>();
  let searchOpen = $state<Record<string, boolean>>({});
  const settings = $derived(branchSidebarSettings(checkoutStore.id));
  const previous = $derived(previousBranch());
  const switchBusy = $derived(checkoutStore.loading || checkoutStore.busy || !!checkoutStore.action?.operation);
  const query = $derived(search.trim().toLowerCase());
  const narrowing = $derived(!!query || settings.scope !== 'all' || settings.merged !== 'all');
  const currentRef = $derived(checkoutStore.status?.currentRef);
  const head = $derived(checkoutStore.status?.head);
  const targets = $derived(checkoutStore.action?.branches ?? []);
  type BranchRow = { name: string; key: string; target?: BranchTarget };
  type BranchSummary = Awaited<ReturnType<BranchworkClient['branchSummary']>>;
  let metadata = $state.raw<{ checkout: string; ref: string; snapshot: BranchSummary } | null>(null);
  const summary = $derived(metadata && metadata.checkout === checkoutStore.id && metadata.ref === currentRef ? metadata.snapshot : null);
  let reviewing = $state(false);
  const detailsByRef = $derived(new Map(summary?.head === head ? summary?.branches.map(item => [item.ref, item]) : []));
  const knownBranches = $derived<BranchRow[]>(checkoutStore.action?.branches
    ? targets.map(target => ({ name: target.name, key: target.ref, target }))
    : checkoutStore.branches.map(name => ({ name, key: name })));
  const matchRows = $derived(knownBranches.filter(({ name, target }) => {
    if (!name.toLowerCase().includes(query)) return false;
    if (settings.scope !== 'all' && settings.scope !== target?.kind) return false;
    if (settings.merged === 'all') return true;
    const merged = mergeState(target);
    return merged !== undefined && (settings.merged === 'merged') === merged;
  }));
  const local = $derived(matchRows.filter(row => row.target?.kind === 'local'));
  const remote = $derived(matchRows.filter(row => row.target?.kind !== 'local'));
  const byRef = $derived(new Map(matchRows.map(row => [row.key, row])));
  const favorites = $derived(settings.favorites.flatMap(ref => byRef.get(ref) ?? []));
  const recent = $derived(settings.recent.flatMap(ref => byRef.get(ref) ?? []));

  function details(target?: BranchTarget) {
    const entry = target && detailsByRef.get(target.ref);
    return entry?.oid === target?.oid ? entry : undefined;
  }
  function mergeState(target?: BranchTarget) {
    if (!target || !head) return undefined;
    if (target.ref === currentRef || target.oid === head) return true;
    return details(target)?.merged;
  }

  $effect(() => {
    const checkout = checkoutStore.id;
    if (!checkout || !onfilter || currentRef === undefined || !targets.length) {
      metadata = null;
      reviewing = false;
      return;
    }
    const client = new BranchworkClient(checkout);
    const ref = currentRef;
    let active = true;
    reviewing = true;
    void client.branchSummary().then(snapshot => {
      if (active && checkoutStore.id === checkout && Array.isArray(snapshot?.branches)) metadata = { checkout, ref, snapshot };
    }).catch(() => { if (active) metadata = null; }).finally(() => { if (active) reviewing = false; });
    return () => { active = false; };
  });

  function update(changes: Partial<BranchSidebarSettings>) {
    if (changes.scope || changes.merged) searchOpen = {};
    updateBranchSidebar(checkoutStore.id, changes);
  }
  function toggleSection(key: string, open: boolean) {
    if (narrowing) searchOpen = { ...searchOpen, [key]: !open };
    else update({ open: { ...settings.open, [key]: !open } });
  }
  function toggleFavorite(ref: string) {
    const opener = document.activeElement;
    update({ favorites: settings.favorites.includes(ref) ? settings.favorites.filter(item => item !== ref) : [...settings.favorites, ref] });
    void tick().then(() => {
      if (opener && !opener.isConnected && document.activeElement === document.body) searchBox?.querySelector('input')?.focus();
    });
  }
  function openSettings() {
    configuring = true;
    void tick().then(() => settingsPanel?.querySelector('select')?.focus());
  }
  function searchKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape' && search) {
      event.preventDefault();
      event.stopPropagation();
      search = '';
      searchOpen = {};
    } else if (event.key === 'Enter' && query) {
      const entry = matchRows.find(row => row.name === search.trim()) ?? (matchRows.length === 1 ? matchRows[0] : null);
      if (entry) onfilter?.(entry.name);
    }
  }
  function clearFilters() {
    search = '';
    update({ scope: 'all', merged: 'all' });
    searchBox?.querySelector('input')?.focus();
  }
  const sectionItems: MenuItem[] = $derived([
    { label: 'Configure branches…', action: openSettings },
    { label: settings.grouped ? 'Show full branch names' : 'Group branches by slash', action: () => update({ grouped: !settings.grouped }) },
  ]);
  function rowItems(row: BranchRow, occupied: string): MenuItem[] {
    const { target, name } = row;
    if (!target) return [{ label: 'Copy branch name', action: () => copyText(name, 'Branch name') }];
    const unavailable = occupied ? `Checked out at ${occupied}`
      : switchBusy ? 'The checkout is busy' : undefined;
    const items = branchActions(target, currentRef, onaction, switchSidebarBranch, unavailable);
    return [
      ...items.slice(0, 2),
      { label: settings.favorites.includes(target.ref) ? 'Remove from favorites' : 'Add to favorites', action: () => toggleFavorite(target.ref) },
      ...items.slice(2),
    ];
  }
</script>
<aside class="explorer-sidebar">
  <!-- Share the repeated icon while keeping every branch in the tab order. -->
  <svg aria-hidden="true" width="0" height="0" style="position:absolute">
    <defs><g id={forkId}><GitFork size={14} /></g></defs>
  </svg>
  <header class="pane-header">
    <h2>Branches</h2>
    <div class="pane-actions">
      <IconButton label="Create branch" size="sm" onclick={() => onaction('create-branch')}><Plus size={15}/></IconButton>
      <IconButton label="Manage branches" size="sm" onclick={() => onaction('branch-picker')}><Settings2 size={15}/></IconButton>
    </div>
  </header>
  {#if onfilter}
    <div class="branch-search" bind:this={searchBox}>
      <SearchInput bind:value={search} placeholder="Find branch" label="Find branch" oninput={() => searchOpen = {}} onkeydown={searchKey} />
      <IconButton label="Configure branches" size="sm" active={configuring || settings.grouped || settings.scope !== 'all' || settings.merged !== 'all'} onclick={() => configuring = !configuring}><ListFilter size={15}/></IconButton>
    </div>
    {#if configuring}
      <div class="branch-settings" bind:this={settingsPanel}>
        <label>Branches <select value={settings.scope} onchange={(event) => update({ scope: event.currentTarget.value as BranchSidebarSettings['scope'] })}>
          <option value="all">Local and remote</option><option value="local">Local</option><option value="remote">Remote</option>
        </select></label>
        <label>Merge status <select value={settings.merged} onchange={(event) => update({ merged: event.currentTarget.value as BranchSidebarSettings['merged'] })}>
          <option value="all">Any status</option><option value="merged">Merged into HEAD</option><option value="unmerged">Not merged into HEAD</option>
        </select></label>
        <label class="group-setting"><input type="checkbox" checked={settings.grouped} onchange={(event) => update({ grouped: event.currentTarget.checked })} /> Group by slash</label>
      </div>
    {/if}
    {#if settings.merged !== 'all'}
      {#if reviewing}<p class="branch-status" role="status">Checking merge status…</p>
      {:else if !summary}<p class="branch-status" role="status">Some merge status is unavailable</p>
      {:else if knownBranches.some(row => mergeState(row.target) === undefined && (settings.scope === 'all' || settings.scope === row.target?.kind))}<p class="branch-status">Showing branches with known merge status</p>{/if}
    {/if}
    <button class="nav-row all-branches" class:selected={!branch} aria-pressed={!branch} title="Show log for all branches" onclick={() => onfilter?.('')}><Network size={14} />All branches</button>
    {#snippet row(entry: BranchRow, grouped: boolean)}
      {@const target = entry.target}
      {@const current = !!target && target.ref === currentRef}
      {@const metadata = details(target)}
      {@const occupied = !current ? metadata?.worktree ?? '' : ''}
      {@const ahead = metadata?.ahead ?? (current ? checkoutStore.status?.ahead : undefined)}
      {@const behind = metadata?.behind ?? (current ? checkoutStore.status?.behind : undefined)}
      {@const counts = (ahead ? `↑${ahead}` : '') + (behind ? `↓${behind}` : '')}
      {@const sync = counts ? `${ahead ?? 0} ahead, ${behind ?? 0} behind upstream` : undefined}
      {@const label = [entry.name, current ? 'HEAD' : '', counts].filter(Boolean).join(' ')}
      {@const favorite = !!target && settings.favorites.includes(target.ref)}
      {@const tools = new RowTools()}
      <div class="branch-row" role="presentation"
        onpointerenter={() => tools.hovered = true} onpointerleave={() => tools.hovered = false}
        onfocusin={() => tools.focused = true}
        onfocusout={(event) => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) tools.focused = false;
        }}>
        <ActionContextMenu label={entry.name} items={rowItems(entry, occupied)}>
          <button class="nav-row" class:selected={branch === entry.name} aria-pressed={branch === entry.name}
            aria-label={label + (current ? ', checked-out branch' : occupied ? ', checked out in another worktree' : '')}
            title={'Filter log by ' + entry.name + (sync ? ' · ' + sync : '')} onclick={() => onfilter?.(entry.name)}>
            {#if current}<GitBranch class="current-branch" size={15} />
            {:else}<svg aria-hidden="true" width="14" height="14"><use href={`#${forkId}`} /></svg>{/if}
            <span>{grouped ? entry.name.split('/').at(-1) : entry.name}</span>
            {#if current}<small title="Checked-out branch">HEAD</small>{/if}
            {#if occupied}
              <small class="worktree-badge" title={`Checked out at ${occupied}`}><FolderTree size={13} /><span class="sr-only">Checked out in another worktree</span></small>
            {/if}
            {#if counts}
              <small class="sync-counts" title={sync}>{counts}</small>
            {/if}
          </button>
          {#if target && (tools.hovered || tools.focused || favorite)}
            <div class="row-tools" class:favorite>
              {#if !current && !occupied && target.kind === 'local'}
                <IconButton size="sm" label={`Checkout ${entry.name}`} disabled={switchBusy} onclick={() => switchSidebarBranch(target.branch)}><LogIn size={13} /></IconButton>
              {/if}
              <IconButton size="sm" label={`Compare ${entry.name} with HEAD`} onclick={() => onaction(`compare:${entry.name}`)}><GitCompareArrows size={13} /></IconButton>
              <IconButton size="sm" label={favorite ? `Remove ${entry.name} from favorites` : `Add ${entry.name} to favorites`} active={favorite} onclick={() => toggleFavorite(target.ref)}><Star size={13} /></IconButton>
            </div>
          {/if}
        </ActionContextMenu>
      </div>
    {/snippet}
    {#snippet tree(node: BranchNode<BranchRow>, section: string)}
      {#each node.entries as entry (entry.key)}{@render row(entry, settings.grouped)}{/each}
      {#each node.groups as group (group.path)}
        {@const key = section + ':' + group.path}
        {@const open = narrowing ? searchOpen[key] ?? true : settings.open[key] ?? true}
        <div class="branch-group">
          <BranchSection title={group.name} {open} ontoggle={() => toggleSection(key, open)} items={sectionItems}>
            {@render tree(group, section)}
          </BranchSection>
        </div>
      {/each}
    {/snippet}
    {#snippet section(label: string, entries: BranchRow[], defaultOpen: boolean, grouped: boolean)}
      {@const open = narrowing ? searchOpen[label] ?? true : settings.open[label] ?? defaultOpen}
      {#if entries.length}
        <BranchSection title={label} count={entries.length} {open} ontoggle={() => toggleSection(label, open)} items={sectionItems}>
          {#if grouped}{@render tree(groupBranchPaths(entries, entry => entry.name, settings.grouped), label)}
          {:else}{#each entries as entry (entry.key)}{@render row(entry, false)}{/each}{/if}
        </BranchSection>
      {/if}
    {/snippet}
    {@render section('Favorites', favorites, true, false)}
    {@render section('Recent', recent, false, false)}
    {#if previous}
      {@const occupied = details(previous)?.worktree}
      <button type="button" class="button ghost sm previous-branch" disabled={switchBusy || !!occupied} aria-keyshortcuts="Alt+P" title={occupied ? `Checked out at ${occupied}` : `Switch back to ${previous.name} (Alt+P)`} onclick={switchPreviousBranch}>
        <Undo2 size={14} /><span class="button-label">Switch back to {previous.name}</span>
      </button>
    {/if}
    {@render section('Local', local, true, true)}
    {@render section('Remote', remote, false, true)}
    {#if narrowing && !matchRows.length && !reviewing}
      <p class="empty-inline" role="status">No matching branches</p>
      <Button size="sm" variant="ghost" onclick={clearFilters}>Clear branch filters</Button>
    {/if}
  {/if}
  <SidebarTags {onaction} />
  <SidebarStashes {onaction} />
  <Button variant="ghost" size="sm" onclick={() => onaction('cleanup')}>Clean up merged branches…</Button>
  <div class="sidebar-bottom">
    <Disclosure title="Repositories" open>
      {#each workspaceStore.repos as repo (repo.id)}
        <ActionContextMenu label={repo.name} items={[
          { label: 'Open log', action: () => router.checkout(repo.id, 'history') },
          { label: 'Open local changes', action: () => router.checkout(repo.id, 'changes') },
          ...repositoryLocationActions(repo.id, repo.path, !!repo.error),
        ]}>
        <button class="nav-row" title={repo.path} onclick={() => router.checkout(repo.id)}>
          {#if repo.id === checkoutStore.id}<FolderGit2 size={15} />{:else}<HardDrive size={14} />{/if}<span>{repo.name}</span>
        </button>
        </ActionContextMenu>
      {/each}
      <Button variant="ghost" size="sm" onclick={() => router.workspace()}>Workspace overview…</Button>
    </Disclosure>
  </div>
</aside>

<style>
  .branch-search { display: flex; align-items: center; gap: 4px; }
  .branch-search :global(.search-input) { flex: 1; }
  .branch-settings { display: grid; gap: 5px; margin: 0 9px 7px; }
  .branch-settings label { display: grid; gap: 2px; color: var(--color-muted); font-size: 12px; }
  .branch-settings select { min-width: 0; color: var(--color-text); background: var(--color-raised); }
  .branch-settings .group-setting { display: flex; align-items: center; }
  .branch-status { margin: 4px 12px; color: var(--color-muted); font-size: 12px; }
  .branch-row { display: flex; align-items: center; min-width: 0; }
  .branch-row .nav-row { flex: 1; min-width: 0; }
  .branch-row .nav-row > span { flex: 1; min-width: 0; }
  .branch-row .nav-row :global(svg) { flex-shrink: 0; }
  .branch-row small { flex-shrink: 0; }
  .row-tools { display: flex; visibility: hidden; flex: none; }
  .row-tools.favorite, .branch-row:hover .row-tools, .branch-row:focus-within .row-tools { visibility: visible; }
  .branch-row:not(:hover):not(:focus-within) .row-tools :global(button:not(.active)) { display: none; }
  .row-tools :global(button) { width: 23px; min-width: 23px; height: 24px; }
  .row-tools :global(button.active svg) { fill: currentColor; }
  .branch-group { margin-inline-start: 6px; }
  .previous-branch { max-width: calc(100% - 24px); }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
