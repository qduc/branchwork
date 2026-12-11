<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { chooseNativeDirectory } from '../api/transport';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { workspaceStore } from '../stores/workspace.svelte';
  import type { WorktreeEntry } from '../types/git';
  let { open = $bindable(false), oncheckout }: { open?: boolean; oncheckout: (id: string) => void } = $props();
  let rows = $state<WorktreeEntry[]>([]);
  let query = $state('');
  let path = $state('');
  let mode = $state('existing');
  let reference = $state('');
  let newBranch = $state('');
  let busy = $state(false);
  let loading = $state(false);
  let error = $state('');
  let resultMessage = $state('');
  let pendingRemoval = $state<string | null>(null);
  let client: BranchworkClient;
  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    void load();
  });
  const filtered = $derived(rows.filter(row => `${row.path} ${row.branch ?? ''} ${row.head ?? ''}`.toLowerCase().includes(query.toLowerCase())));
  async function load() {
    loading = true; error = '';
    try { rows = await client.worktrees(); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function browse() {
    const selection = await chooseNativeDirectory('worktree-parent', checkoutStore.status?.root);
    if (selection) path = `${selection.path}${selection.separator}branchwork-worktree`;
  }
  async function add() {
    if (busy || !workspaceStore.canAdd || client.checkout !== checkoutStore.id) return;
    busy = true; error = ''; resultMessage = '';
    try {
      await client.worktrees({ op: 'add', ref: reference, detached: mode === 'detached' ? '1' : '0', ...(mode === 'new' ? { newBranch } : {}) }, path);
      path = '';
      await load();
      resultMessage = 'Worktree added.';
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
  async function openEntry(entry: WorktreeEntry) {
    if (busy || client.checkout !== checkoutStore.id) return;
    const saved = workspaceStore.repos.find(repo => repo.path === entry.path && !repo.error);
    if (saved) {
      oncheckout(saved.id);
      open = false;
      return;
    }
    if (!workspaceStore.canAdd) return;
    busy = true; error = '';
    try {
      const result = await workspaceStore.action('add', entry.path) as {id: string};
      if (client.checkout === checkoutStore.id) { oncheckout(result.id); open = false; }
    }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
  async function remove() {
    if (!pendingRemoval || busy || !workspaceStore.canAdd || client.checkout !== checkoutStore.id) return;
    const path = pendingRemoval;
    busy = true; error = ''; resultMessage = '';
    try {
      const result = await client.worktrees({ op: 'remove', confirm: path }, path);
      pendingRemoval = null;
      await workspaceStore.load();
      await load();
      const warning = typeof result.workspaceWarning === 'string' ? result.workspaceWarning : '';
      resultMessage = warning ? `Worktree removed. ${warning}` : 'Worktree removed.';
    }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Worktrees" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={busy || loading} {error}>
  {#if pendingRemoval}
    <h3>Remove this worktree?</h3>
    <p><code>{pendingRemoval}</code></p>
    <p>Git will remove the checkout directory after confirming it has no local changes.</p>
  {:else}
  {#if resultMessage}<p role="status">{resultMessage}</p>{/if}
  <SearchInput bind:value={query} label="Find worktrees" />
  <div class="workflow-list">{#each filtered as entry (entry.path)}<section><strong>{entry.path}</strong><small>{entry.branch || (entry.bare ? 'Bare repository' : 'Detached HEAD')} · {entry.current ? 'Current' : entry.locked ? 'Locked' : entry.missing ? 'Missing' : 'Linked worktree'}</small><div>{#if entry.openable && (workspaceStore.canAdd || workspaceStore.repos.some(repo => repo.path === entry.path && !repo.error))}<Button onclick={() => openEntry(entry)} disabled={busy}>Open</Button>{/if}{#if entry.removable && workspaceStore.canAdd}<Button variant="danger" onclick={() => { pendingRemoval = entry.path; error = ''; }} disabled={busy}>Remove…</Button>{/if}</div></section>{:else}<p class="empty-inline">{loading ? 'Loading…' : 'No matching worktrees.'}</p>{/each}</div>
  {#if workspaceStore.canAdd}
  <h3>Add worktree</h3>
  <label>New worktree path<input bind:value={path} placeholder="/absolute/path/to/new-worktree" /></label>
  <Button onclick={browse}>Choose parent folder…</Button>
  <label>Checkout mode<select bind:value={mode}><option value="existing">Existing branch</option><option value="new">Create a branch</option><option value="detached">Detached revision</option></select></label>
  <label>Starting branch or revision<input bind:value={reference} placeholder={checkoutStore.status?.branch ?? 'HEAD'} /></label>
  {#if mode === 'new'}<label>New branch name<input bind:value={newBranch} /></label>{/if}
  {/if}
  {/if}
  {#snippet footer()}
    {#if pendingRemoval}
      <Button onclick={() => { pendingRemoval = null; error = ''; }} disabled={busy}>Cancel</Button>
      <Button onclick={remove} variant="danger" disabled={busy}>Remove worktree</Button>
    {:else}
      <Button onclick={() => open = false} disabled={busy}>Close</Button>
      {#if workspaceStore.canAdd}<Button onclick={add} variant="primary" disabled={busy || loading || !path || !reference || (mode === 'new' && !newBranch)}>Add worktree</Button>{/if}
    {/if}
  {/snippet}
</Modal>
