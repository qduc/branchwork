<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { ArrowDown, ArrowUp, ArrowUpDown, FolderOpen, GitBranch, RefreshCw } from '@lucide/svelte';
  import { sharedFolders } from '../../sharedFolders';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { router } from '../../stores/router.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import { isNative, openNativeRepository } from '../../api/transport';
  import Button from '../../components/ui/Button.svelte';
  import FileMenu from '../../components/ui/FileMenu.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import NavigationButtons from '../../components/ui/NavigationButtons.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import Select from '../../components/ui/Select.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import RepoCard from './RepoCard.svelte';
  import WelcomeCard from './WelcomeCard.svelte';
  import ManageReposSidebar from './ManageReposSidebar.svelte';
  let { onswitch, begincheckout }: { onswitch: () => void; begincheckout: () => (id: string) => void } = $props();
  const shared = $derived(sharedFolders(workspaceStore.repos));
  let live = true;
  let repoList = $state<HTMLUListElement>();
  function rows() {
    return Array.from(repoList?.querySelectorAll<HTMLButtonElement>('[data-repository-open]') ?? []);
  }
  onMount(() => {
    const previous = workspaceStore.returnTo;
    void workspaceStore.load().then(async () => {
      if (!previous || !live) return;
      await tick();
      if (document.activeElement === document.body) {
        (rows().find(row => row.dataset.repositoryOpen === previous) ?? document.getElementById('search-saved'))?.focus();
      }
    });
  });
  onDestroy(() => { live = false; });
  function open(id: string, view?: 'changes') {
    workspaceStore.returnTo = id;
    if (view) router.checkout(id, view);
    else router.checkout(id);
  }
  async function forget(id: string) {
    const index = rows().findIndex(row => row.dataset.repositoryOpen === id);
    await workspaceStore.forget(id);
    await tick();
    const remaining = rows();
    if (live && document.activeElement === document.body) {
      (remaining[index] ?? remaining.at(-1) ?? document.getElementById('welcome-open') ?? document.getElementById('search-saved'))?.focus();
    }
  }
  function clearFilters() {
    workspaceStore.query = '';
    workspaceStore.status = '';
    workspaceStore.attentionOnly = false;
    document.getElementById('search-saved')?.focus();
  }
  async function openFolder() {
    const finish = begincheckout();
    if (!isNative()) {
      document.getElementById('repo-path')?.focus();
      return;
    }
    workspaceStore.error = '';
    try {
      const id = await openNativeRepository();
      if (id) {
        await workspaceStore.load();
        if (live) finish(id);
      }
    } catch (error) {
      if (live) workspaceStore.error = error instanceof Error ? error.message : String(error);
    }
  }
  function openClone() {
    begincheckout();
    const source = document.getElementById('clone-source');
    const form = source?.closest('details');
    if (form) form.open = true;
    source?.focus();
  }
  function navigateRepositories(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    const buttons = rows().filter(row => row.getAttribute('aria-disabled') === 'false');
    const index = buttons.indexOf(event.currentTarget as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case 'Enter':
        if (event.currentTarget instanceof HTMLInputElement && workspaceStore.filtered.length === 1 && buttons.length === 1) {
          event.preventDefault();
          buttons[0].click();
        }
        return;
      case 'Escape':
        if (event.currentTarget instanceof HTMLInputElement) clearFilters();
        return;
      case 'ArrowDown': next = buttons[index + 1]; break;
      case 'ArrowUp': next = buttons[index < 0 ? buttons.length - 1 : index - 1]; break;
      case 'Home': if (index >= 0) next = buttons[0]; break;
      case 'End': if (index >= 0) next = buttons.at(-1); break;
      default: return;
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }
</script>

<div class="project-launcher">
  <header class="launcher-titlebar" class:window-header={window.__BRANCHWORK_TITLEBAR__}>
    <div class="launcher-leading">
      <div class="brand"><span class="brand-mark">B</span><strong>Branchwork</strong></div>
      <FileMenu />
      <NavigationButtons />
    </div>
    <div class="titlebar-actions">
      {#if workspaceStore.canAdd && workspaceStore.repos.length}
        <Button onclick={openFolder} variant="primary">
          {#snippet icon()}<FolderOpen size={15} />{/snippet}
          Open repository…
        </Button>
      {/if}
      {#if workspaceStore.repos.length}<Button onclick={onswitch}>
        {#snippet icon()}<GitBranch size={15} />{/snippet}
        Switch repository
      </Button>{/if}
    </div>
  </header>

  <div class="launcher-layout">
    <main aria-label="Workspace" class:populated={workspaceStore.repos.length > 0}>
      {#if workspaceStore.repos.length || !workspaceStore.canAdd || workspaceStore.error}
      <div class="launcher-heading">
        <h1 id="workspace-heading">Recent repositories</h1>
        <IconButton label="Refresh repositories" onclick={() => workspaceStore.load(true)} disabled={workspaceStore.loading}>
          <RefreshCw size={14} class={workspaceStore.loading ? 'spinning' : ''} />
        </IconButton>
      </div>
      {/if}
      {#if workspaceStore.error}<p id="workspace-error" class="error" role="alert">{workspaceStore.error}</p>{/if}

      {#if workspaceStore.repos.length}
        <div class="launcher-filters">
          <SearchInput id="search-saved" bind:value={workspaceStore.query} label="Find saved repositories" shortcut="/" placeholder="Name, path, or branch" onkeydown={navigateRepositories} oninput={(query) => workspaceStore.prioritize(query)} />
          <Select bind:value={workspaceStore.status} label="Repository status" options={[
            {value:'',label:'Any status'},{value:'operation',label:'Interrupted operations'},{value:'changed',label:'Changed files'},
            {value:'ahead',label:'Commits to push'},{value:'behind',label:'Commits to pull'},{value:'unavailable',label:'Unavailable'}
          ]} />
          <label class="checkbox"><input type="checkbox" bind:checked={workspaceStore.attentionOnly} /> Needs attention</label>
          <div class="density-control">
            <SegmentedControl label="Row density" bind:value={preferences.rowDensity} onchange={(value) => preferences.setDensity(value as typeof preferences.rowDensity)}
              options={[{value:'compact',label:'Compact'},{value:'standard',label:'Standard'},{value:'relaxed',label:'Relaxed'}]} />
          </div>
        </div>

        <div class="repository-headings" class:has-actions={workspaceStore.canAdd}>
          <button type="button" title={workspaceStore.order === 'reverse' ? 'Restore saved order' : workspaceStore.order === 'name' ? 'Sort by name, Z to A' : 'Sort by name, A to Z'}
            onclick={() => workspaceStore.order = workspaceStore.order === 'saved' ? 'name' : workspaceStore.order === 'name' ? 'reverse' : 'saved'}>
            Repository
            {#if workspaceStore.order === 'name'}<ArrowUp size={12} />{:else if workspaceStore.order === 'reverse'}<ArrowDown size={12} />{:else}<ArrowUpDown size={12} />{/if}
          </button><span>Branch</span><span>Status</span>
        </div>
        <ul id="repos" aria-label="Recent repositories" bind:this={repoList} data-density={preferences.rowDensity}>
          {#each workspaceStore.filtered as repo (repo.id)}
            <RepoCard {repo} shared={shared.get(repo.name)} canForget={workspaceStore.canAdd} onclick={() => open(repo.id)}
              onopenchanges={() => open(repo.id, 'changes')}
              onforget={() => forget(repo.id)} onkeydown={navigateRepositories} />
          {:else}
            <li class="empty-inline">{workspaceStore.checking ? 'Checking repository status…' : 'No repositories match these filters.'}
              <Button size="sm" onclick={clearFilters}>Clear filters</Button>
            </li>
          {/each}
        </ul>
      {:else if workspaceStore.loading}
        <p class="empty-inline" role="status">Loading repositories…</p>
      {:else if workspaceStore.canAdd}
        <WelcomeCard onopen={openFolder} onclone={openClone} {begincheckout} />
      {:else}
        <p class="empty-inline">No saved repositories.</p>
      {/if}
    </main>

    {#if workspaceStore.canAdd}<ManageReposSidebar onopen={open} />{/if}
  </div>

  <footer class="launcher-status">
    {#if workspaceStore.repos.length}
      <span>{workspaceStore.filtered.length === workspaceStore.repos.length ? workspaceStore.repos.length : `${workspaceStore.filtered.length} of ${workspaceStore.repos.length}`} {workspaceStore.repos.length === 1 ? 'repository' : 'repositories'}</span>
      <span class:attention={workspaceStore.attentionCount > 0}>{workspaceStore.attentionCount} {workspaceStore.attentionCount === 1 ? 'needs' : 'need'} attention</span>
      <span class="checking" aria-live="polite">{workspaceStore.checking ? 'Checking status…' : ''}</span>
      <span class="keyboard-hint"><kbd>↑</kbd><kbd>↓</kbd> Navigate <kbd>Enter</kbd> Open</span>
    {/if}
  </footer>
</div>

<style>
  .project-launcher {
    display: grid;
    grid-template-rows: minmax(44px, auto) minmax(0, 1fr) minmax(26px, auto);
    height: 100%;
    overflow: auto;
    background: var(--color-bg);
  }
  .launcher-titlebar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-line);
    background: var(--color-side);
  }
  .titlebar-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .launcher-leading { display: flex; align-items: center; gap: 5px; }
  .launcher-layout { display: flex; min-width: 0; min-height: 0; }
  main {
    --repository-columns: minmax(116px, 1.3fr) minmax(78px, .9fr) minmax(104px, 1fr);
    min-width: 0;
    overflow: auto;
    flex: 1;
    background: var(--color-panel);
  }
  main.populated { display: flex; flex-direction: column; }
  .launcher-heading {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 36px;
    padding: 3px 8px 3px 12px;
    border-bottom: 1px solid var(--color-line);
  }
  h1 { font-size: 13px; font-weight: 650; }
  .error { padding: 8px 12px; border-bottom: 1px solid var(--color-line); }
  .launcher-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-line);
  }
  .launcher-filters :global(.search-input) { flex: 1 1 180px; }
  .density-control { margin-left: auto; }
  .repository-headings {
    display: grid;
    grid-template-columns: var(--repository-columns);
    gap: 12px;
    align-items: center;
    min-height: 26px;
    padding: 0 12px;
    color: var(--color-muted);
    background: var(--color-side);
    border-bottom: 1px solid var(--color-line);
    font-size: 11px;
    font-weight: 600;
  }
  .repository-headings.has-actions { padding-right: 48px; }
  .repository-headings button { justify-self: start; display: flex; align-items: center; gap: 5px; padding: 4px 0; }
  .repository-headings button:hover { color: var(--color-accent); }
  #repos { list-style: none; margin: 0; padding: 0; overflow: auto; min-height: 62px; }
  #repos[data-density='compact'] { --repository-row-height: 38px; }
  #repos[data-density='relaxed'] { --repository-row-height: 56px; }
  .launcher-status {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 12px;
    padding: 2px 12px;
    color: var(--color-muted);
    background: var(--color-side);
    border-top: 1px solid var(--color-line);
    font-size: 11px;
  }
  .checking { margin-left: auto; }
  .keyboard-hint { display: flex; align-items: center; gap: 3px; }
  .keyboard-hint kbd:nth-child(3) { margin-left: 6px; }

  @media (max-width: 790px) {
    .launcher-layout { flex-direction: column; overflow: auto; }
    main { flex: none; }
    main.populated { max-height: 100%; }
  }
  @media (max-width: 600px), (min-width: 791px) and (max-width: 881px) {
    main { --repository-columns: minmax(0, 1.45fr) minmax(0, 1fr); }
    .repository-headings span:last-child, .keyboard-hint { display: none; }
  }
</style>
