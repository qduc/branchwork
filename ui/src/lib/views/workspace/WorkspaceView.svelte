<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { FolderOpen, GitBranch, RefreshCw } from '@lucide/svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { router } from '../../stores/router.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import { isNative, openNativeRepository } from '../../api/transport';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import Select from '../../components/ui/Select.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import RepoCard from './RepoCard.svelte';
  import WelcomeCard from './WelcomeCard.svelte';
  import ManageReposSidebar from './ManageReposSidebar.svelte';
  import SampleRepoModal from '../../modals/SampleRepoModal.svelte';
  let { onswitch, begincheckout }: { onswitch: () => void; begincheckout: () => (id: string) => void } = $props();
  let sampleOpen = $state(false);
  let live = true;
  onMount(() => { void workspaceStore.load(); });
  onDestroy(() => { live = false; });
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
</script>
<div class="workspace-page">
  <header class="workspace-top"><div class="brand"><span class="brand-mark">B</span>Branchwork</div>{#if workspaceStore.canAdd && workspaceStore.repos.length}<Button onclick={openFolder} variant="primary">{#snippet icon()}<FolderOpen size={15} />{/snippet}Open repository…</Button>{/if}</header>
  <main>
    <div class="workspace-heading"><div><h1>Workspace</h1><p class="muted">Repositories you have opened in Branchwork</p></div><div class="toolbar">
      <Button onclick={onswitch} disabled={!workspaceStore.repos.length}>{#snippet icon()}<GitBranch size={15} />{/snippet}Switch repository</Button>
      <IconButton label="Refresh repositories" onclick={() => workspaceStore.load(true)} disabled={workspaceStore.loading}><RefreshCw size={15} class={workspaceStore.loading ? 'spinning' : ''} /></IconButton>
    </div></div>
    {#if workspaceStore.error}<p id="workspace-error" class="error" role="alert">{workspaceStore.error}</p>{/if}
    <div class="workspace-layout">
      <section>
        {#if workspaceStore.repos.length}
          <div class="workspace-totals"><span><strong>{workspaceStore.repos.length}</strong> {workspaceStore.repos.length === 1 ? 'repository' : 'repositories'}</span><span class:attention={workspaceStore.attentionCount > 0}><strong>{workspaceStore.attentionCount}</strong> {workspaceStore.attentionCount === 1 ? 'needs' : 'need'} attention</span><span><strong>{workspaceStore.repos.length - workspaceStore.attentionCount}</strong> without alerts</span>{#if workspaceStore.checking}<span class="muted">Checking status…</span>{/if}</div>
          <div class="repo-list">
            <div class="list-heading"><div><h2>Saved repositories</h2><span class="muted">{workspaceStore.filtered.length} shown</span></div><div class="filters">
              <SearchInput bind:value={workspaceStore.query} label="Find saved repositories" shortcut="/" placeholder="Name, path, or branch" />
              <Select bind:value={workspaceStore.status} label="Repository status" options={[{value:'',label:'Any status'},{value:'operation',label:'Interrupted operations'},{value:'changed',label:'Changed files'},{value:'ahead',label:'Commits to push'},{value:'behind',label:'Commits to pull'},{value:'unavailable',label:'Unavailable'}]} />
              <label class="checkbox"><input type="checkbox" bind:checked={workspaceStore.attentionOnly} /> Needs attention</label>
              <SegmentedControl label="Row density" bind:value={preferences.rowDensity} onchange={(value) => preferences.setDensity(value as typeof preferences.rowDensity)} options={[{value:'compact',label:'Compact'},{value:'standard',label:'Standard'},{value:'relaxed',label:'Relaxed'}]} />
            </div></div>
            <ul id="repos" data-density={preferences.rowDensity}>{#each workspaceStore.filtered as repo (repo.id)}<RepoCard {repo} canForget={workspaceStore.canAdd} onclick={() => router.checkout(repo.id)} onforget={() => void workspaceStore.forget(repo.id)} />{:else}<li class="empty-inline">No repositories match these filters.</li>{/each}</ul>
          </div>
        {:else if workspaceStore.loading}<p class="empty-inline">Loading repositories…</p>
        {:else if workspaceStore.canAdd}<WelcomeCard onopen={openFolder} onclone={openClone} onsample={() => { begincheckout(); sampleOpen = true; }} />{:else}<p class="empty-inline">No saved repositories.</p>{/if}
      </section>
      {#if workspaceStore.canAdd}<ManageReposSidebar />{/if}
    </div>
  </main>
</div>
<SampleRepoModal bind:open={sampleOpen} begincheckout={begincheckout} />
