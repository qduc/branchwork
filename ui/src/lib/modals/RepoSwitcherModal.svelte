<script lang="ts">
  import { FolderOpen, Search } from '@lucide/svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { workspaceStore } from '../stores/workspace.svelte';
  import { router } from '../stores/router.svelte';
  import { isNative, openNativeRepository } from '../api/transport';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let query = $state('');
  const repos = $derived(workspaceStore.repos.filter(repo => `${repo.name} ${repo.path} ${repo.branch ?? ''}`.toLowerCase().includes(query.toLowerCase())));
  async function openRepository() {
    if (isNative()) {
      const id = await openNativeRepository();
      if (!id) return;
      router.checkout(id);
    } else router.workspace();
    open = false;
  }
</script>
<Modal title="Switch repository" bind:open size="md">
  <label class="command-search"><Search size={15} /><input bind:value={query} placeholder="Search saved repositories…" aria-label="Search saved repositories" /></label>
  <div class="repo-switch-results" role="listbox">{#each repos as repo}<button role="option" aria-selected={repo.id === router.route.page && (router.route as {checkoutId:string}).checkoutId === repo.id} onclick={() => { router.checkout(repo.id); open = false; }}><span><strong>{repo.name}</strong><small>{repo.path}</small></span><em>{repo.branch ?? repo.error ?? ''}</em></button>{:else}<p>No repositories match.</p>{/each}</div>
  {#snippet footer()}<Button onclick={() => { router.workspace(); open = false; }}>Workspace overview</Button><Button onclick={openRepository}>{#snippet icon()}<FolderOpen size={14} />{/snippet}Open repository…</Button>{/snippet}
</Modal>
