<script lang="ts">
  import { FolderOpen, Search } from '@lucide/svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { workspaceStore } from '../stores/workspace.svelte';
  import { router } from '../stores/router.svelte';
  import { isNative, openNativeRepository } from '../api/transport';
  let { open = $bindable(false), oncheckout }: { open?: boolean; oncheckout: (id: string) => void } = $props();
  let query = $state('');
  let error = $state('');
  let busy = $state(false);
  const repos = $derived(workspaceStore.repos.filter(repo => `${repo.name} ${repo.path} ${repo.branch ?? ''}`.toLowerCase().includes(query.toLowerCase())));
  async function openRepository() {
    if (busy) return;
    busy = true;
    error = '';
    try {
      if (isNative()) {
        const id = await openNativeRepository();
        if (!id) return;
        await workspaceStore.load();
        oncheckout(id);
      } else router.workspace();
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>
<Modal title="Switch repository" bind:open size="md" popover={true} {busy} {error}>
  <label class="command-search"><Search size={15} /><input bind:value={query} placeholder="Search saved repositories…" aria-label="Search saved repositories" /></label>
  <div class="repo-switch-results" role="listbox">{#each repos as repo}<button role="option" aria-selected={router.route.page === 'checkout' && router.route.checkoutId === repo.id} disabled={busy || Boolean(repo.error)} onclick={() => { oncheckout(repo.id); open = false; }}><span><strong>{repo.name}</strong><small>{repo.path}</small></span><em>{repo.branch ?? repo.error ?? ''}</em></button>{:else}<p>No repositories match.</p>{/each}</div>
  {#snippet footer()}<Button onclick={() => { router.workspace(); open = false; }}>Workspace overview</Button>{#if workspaceStore.canAdd}<Button onclick={openRepository}>{#snippet icon()}<FolderOpen size={14} />{/snippet}Open repository…</Button>{/if}{/snippet}
</Modal>
