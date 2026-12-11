<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { chooseNativeDirectory } from '../api/transport';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { router } from '../stores/router.svelte';
  import { toasts } from '../stores/toast.svelte';
  import type { WorktreeEntry } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let rows = $state<WorktreeEntry[]>([]);
  let query = $state('');
  let path = $state('');
  let mode = $state('existing');
  let reference = $state('');
  let newBranch = $state('');
  let busy = $state(false);
  let loading = $state(false);
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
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
    busy = true; error = '';
    try {
      await client.worktrees({ op: 'add', ref: reference, detached: mode === 'detached' ? '1' : '0', ...(mode === 'new' ? { newBranch } : {}) }, path);
      path = ''; await load(); toasts.notify('Worktree added.', 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
  async function openEntry(entry: WorktreeEntry) {
    busy = true; error = '';
    try { const result = await client.workspaceAction('add', entry.path) as {id: string}; router.checkout(result.id); open = false; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
  async function remove(entry: WorktreeEntry) {
    busy = true; error = '';
    try { await client.worktrees({ op: 'remove', confirm: entry.path }, entry.path); await load(); toasts.notify('Worktree removed.', 'success'); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Worktrees" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={busy || loading} {error}>
  <SearchInput bind:value={query} label="Find worktrees" />
  <div class="workflow-list">{#each filtered as entry}<section><strong>{entry.path}</strong><small>{entry.branch || (entry.bare ? 'Bare repository' : 'Detached HEAD')} · {entry.current ? 'Current' : entry.locked ? 'Locked' : entry.missing ? 'Missing' : 'Linked worktree'}</small><div>{#if entry.openable}<Button onclick={() => openEntry(entry)} disabled={busy}>Open</Button>{/if}{#if entry.removable}<Button variant="danger" onclick={() => remove(entry)} disabled={busy}>Remove…</Button>{/if}</div></section>{:else}<p class="empty-inline">{loading ? 'Loading…' : 'No matching worktrees.'}</p>{/each}</div>
  <h3>Add worktree</h3>
  <label>New worktree path<input bind:value={path} placeholder="/absolute/path/to/new-worktree" /></label>
  <Button onclick={browse}>Choose parent folder…</Button>
  <label>Checkout mode<select bind:value={mode}><option value="existing">Existing branch</option><option value="new">Create a branch</option><option value="detached">Detached revision</option></select></label>
  <label>Starting branch or revision<input bind:value={reference} placeholder={checkoutStore.status?.branch ?? 'HEAD'} /></label>
  {#if mode === 'new'}<label>New branch name<input bind:value={newBranch} /></label>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Close</Button><Button onclick={add} variant="primary" disabled={busy || loading || !path || !reference || (mode === 'new' && !newBranch)}>Add worktree</Button>{/snippet}
</Modal>
