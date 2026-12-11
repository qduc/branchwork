<script lang="ts">
  import { onMount } from 'svelte';
  import { FolderOpen, GitBranch, RefreshCw } from '@lucide/svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { router } from '../../stores/router.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import { chooseNativeDirectory, isNative, openNativeRepository } from '../../api/transport';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import Select from '../../components/ui/Select.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import RepoCard from './RepoCard.svelte';
  import WelcomeCard from './WelcomeCard.svelte';
  import ManageReposSidebar from './ManageReposSidebar.svelte';
  import SampleRepoModal from '../../modals/SampleRepoModal.svelte';
  let { onswitch }: { onswitch: () => void } = $props();
  let sampleOpen = $state(false);
  let showManage = $state(true);
  onMount(() => { void workspaceStore.load(); });
  async function openFolder() {
    const selection = isNative() ? await openNativeRepository() : await chooseNativeDirectory('checkout');
    if (selection) {
      if (typeof selection === 'string') {
        router.checkout(selection);
      } else {
        const result = await workspaceStore.action('add', selection.path) as unknown as { id?: string };
        if (result.id) router.checkout(result.id);
      }
    } else {
      showManage = true;
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.manage-repos input')?.focus());
    }
  }
</script>
<div class="workspace-page">
  <header class="workspace-top"><div class="brand"><span class="brand-mark">B</span>Branchwork</div>{#if workspaceStore.repos.length}<Button onclick={openFolder} variant="primary">{#snippet icon()}<FolderOpen size={15} />{/snippet}Open repository…</Button>{/if}</header>
  <main>
    <div class="workspace-heading"><div><h1>Workspace</h1><p class="muted">Repositories you have opened in Branchwork</p></div><div class="toolbar">
      <Button onclick={onswitch} disabled={!workspaceStore.repos.length}>{#snippet icon()}<GitBranch size={15} />{/snippet}Switch repository</Button>
      <IconButton label="Refresh repositories" onclick={() => workspaceStore.load(true)} disabled={workspaceStore.loading}><RefreshCw size={15} class={workspaceStore.loading ? 'spinning' : ''} /></IconButton>
    </div></div>
    {#if workspaceStore.error}<p id="workspace-error" class="error" role="alert">{workspaceStore.error}</p>{/if}
    <div class="workspace-layout">
      <section>
        {#if workspaceStore.repos.length}
          <div class="workspace-totals"><span><strong>{workspaceStore.repos.length}</strong> repositories</span><span class:attention={workspaceStore.attentionCount > 0}><strong>{workspaceStore.attentionCount}</strong> need attention</span><span><strong>{workspaceStore.repos.length - workspaceStore.attentionCount}</strong> without alerts</span>{#if workspaceStore.checking}<span class="muted">Checking status…</span>{/if}</div>
          <div class="repo-list">
            <div class="list-heading"><div><h2>Saved repositories</h2><span class="muted">{workspaceStore.filtered.length} shown</span></div><div class="filters">
              <SearchInput bind:value={workspaceStore.query} label="Find saved repositories" shortcut="/" placeholder="Name, path, or branch" />
              <Select bind:value={workspaceStore.status} label="Repository status" options={[{value:'',label:'Any status'},{value:'operation',label:'Interrupted operations'},{value:'changed',label:'Changed files'},{value:'ahead',label:'Commits to push'},{value:'behind',label:'Commits to pull'},{value:'unavailable',label:'Unavailable'}]} />
              <label class="checkbox"><input type="checkbox" bind:checked={workspaceStore.attentionOnly} /> Needs attention</label>
              <SegmentedControl label="Row density" bind:value={preferences.rowDensity} onchange={(value) => preferences.setDensity(value as typeof preferences.rowDensity)} options={[{value:'compact',label:'Compact'},{value:'standard',label:'Standard'},{value:'relaxed',label:'Relaxed'}]} />
            </div></div>
            <ul id="repos" data-density={preferences.rowDensity}>{#each workspaceStore.filtered as repo (repo.id)}<RepoCard {repo} onclick={() => router.checkout(repo.id)} onforget={() => void workspaceStore.forget(repo.id)} />{:else}<li class="empty-inline">No repositories match these filters.</li>{/each}</ul>
          </div>
        {:else if workspaceStore.loading}<p class="empty-inline">Loading repositories…</p>
        {:else}<WelcomeCard onadd={() => { showManage = true; }} onsample={() => sampleOpen = true} />{/if}
      </section>
      {#if showManage}<ManageReposSidebar />{/if}
    </div>
  </main>
</div>
<SampleRepoModal bind:open={sampleOpen} oncreated={(id) => router.checkout(id)} />
