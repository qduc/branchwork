<script lang="ts">
  import { Check, FolderOpen, GitBranch, Search } from '@lucide/svelte';
  import { tick } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { matchesRepository, workspaceStore } from '../stores/workspace.svelte';
  import { router } from '../stores/router.svelte';
  import { isNative, openNativeRepository } from '../api/transport';
  let { open = $bindable(false), oncheckout }: { open?: boolean; oncheckout: (id: string) => void } = $props();
  let query = $state('');
  let selected = $state('');
  let error = $state('');
  let busy = $state(false);
  const current = $derived(router.route.page === 'checkout' ? router.route.checkoutId : '');
  const search = $derived(query.trim().toLocaleLowerCase());
  const repos = $derived(workspaceStore.repos.filter(repo => matchesRepository(repo, search)));
  const available = $derived(repos.filter(repo => !repo.error));
  // Never let a missing exact match turn Enter into a different checkout.
  const best = $derived(repos.find(repo => repo.name.toLocaleLowerCase() === search ||
    repo.path.toLocaleLowerCase() === search) ?? available[0]);
  const active = $derived(selected ? available.find(repo => repo.id === selected)
    : search && !best?.error ? best : undefined);
  $effect(() => {
    const id = active?.id;
    if (id) document.getElementById('switch-' + id)?.scrollIntoView?.({ block: 'nearest' });
  });

  function choose(id: string) {
    if (busy || !available.some(repo => repo.id === id)) return;
    workspaceStore.returnTo = id;
    oncheckout(id);
    open = false;
  }
  function navigate(event: KeyboardEvent) {
    if (busy || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter' && active) {
      event.preventDefault();
      choose(active.id);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && available.length) {
      event.preventDefault();
      const index = active ? available.indexOf(active) : -1;
      const next = event.key === 'ArrowDown' ? index + 1 : index < 0 ? available.length - 1 : index - 1;
      selected = available[Math.min(available.length - 1, Math.max(0, next))].id;
    }
  }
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
      } else {
        router.workspace();
        open = false;
        await tick();
        document.getElementById('repo-path')?.focus();
        return;
      }
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>
<Modal title="Switch repository" bind:open size="md" popover={true} {busy} error={error || workspaceStore.error}>
  <label class="command-search"><Search size={15} />
    <input role="combobox" aria-expanded="true" aria-controls="switch-repositories" aria-autocomplete="list"
      aria-activedescendant={active ? 'switch-' + active.id : undefined}
      bind:value={query} placeholder="Name, path, or branch" aria-label="Search saved repositories"
      oninput={(event) => { selected = ''; workspaceStore.prioritize(event.currentTarget.value); }} onkeydown={navigate} />
  </label>
  <div id="switch-repositories" class="repo-switch-results" role="listbox" aria-label="Saved repositories">
    {#each repos as repo (repo.id)}
      <button role="option" id={'switch-' + repo.id} tabindex="-1" aria-selected={repo.id === active?.id}
        aria-current={current === repo.id ? 'true' : undefined} title={repo.error || repo.path}
        disabled={busy || Boolean(repo.error)} onclick={() => choose(repo.id)}>
        <span><strong>{repo.name}</strong><small>{repo.path}</small></span>
        <em title={repo.error || repo.branch || undefined}>
          {#if repo.error}Unavailable
          {:else if repo.branch}<GitBranch size={12} /><span>{repo.branch}</span>
          {:else if repo.checkedAt}Detached HEAD{/if}
        </em>
        {#if current === repo.id}<Check size={14} aria-label="Current repository" />{/if}
      </button>
    {:else}
      <p class="empty-inline">{workspaceStore.loading ? 'Loading repositories…' : workspaceStore.checking ? 'Checking branches…' : 'No repositories match.'}</p>
    {/each}
  </div>
  {#snippet footer()}<Button onclick={() => { router.workspace(); open = false; }}>Workspace overview</Button>{#if workspaceStore.canAdd}<Button onclick={openRepository}>{#snippet icon()}<FolderOpen size={14} />{/snippet}Open repository…</Button>{/if}{/snippet}
</Modal>

<style>
  .repo-switch-results { grid-template-columns: minmax(0, 1fr); }
  .repo-switch-results button { min-width: 0; }
  button[aria-selected="true"] { background: var(--color-selection); }
  button > span { flex: 1; }
  button > em { min-width: 0; max-width: 38%; display: flex; align-items: center; gap: 4px; }
  button > em :global(svg) { flex: none; }
  strong, small, em span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  small { color: var(--color-muted); }
</style>
