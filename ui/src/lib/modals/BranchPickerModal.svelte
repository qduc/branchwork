<script lang="ts">
  import { tick } from 'svelte';
  import { BranchworkClient } from '../api/client';
  import { navigateResults } from './resultNavigation';
  import { branchActions } from '../git/branchActions';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { router } from '../stores/router.svelte';
  import { checkoutStore } from '../stores/checkout.svelte';
  import ActionContextMenu from '../components/ui/ActionContextMenu.svelte';
  let { open = $bindable(false), oncreate, onaction }: { open?: boolean; oncreate?: () => void; onaction: (action: string) => void } = $props();
  let query = $state('');
  let busy = $state('');
  let error = $state('');
  let list = $state<HTMLDivElement>();
  let occupied = $state.raw(new Map<string, string>());
  const detached = $derived(checkoutStore.status?.currentRef === '');
  const unborn = $derived(checkoutStore.status?.head === '');
  const branches = $derived(checkoutStore.action?.branches?.filter(item =>
    item.kind === 'local' && item.branch.toLowerCase().includes(query.trim().toLowerCase())
  ) ?? []);
  $effect(() => {
    if (!open) return;
    let active = true;
    const client = new BranchworkClient(checkoutStore.id);
    void client.worktrees().then(rows => {
      if (active) occupied = new Map(rows.filter(row => row.branch && !row.current).map(row => [row.branch!, row.path]));
    }).catch(() => { /* Git still checks worktree occupancy on every switch. */ });
    return () => { active = false; };
  });
  function navigate(event: KeyboardEvent) {
    if (event.isComposing || busy) return;
    if (event.key === 'Enter' && event.currentTarget instanceof HTMLInputElement) {
      event.preventDefault();
      const match = branches.find(item => item.branch === query.trim()) ?? (branches.length === 1 ? branches[0] : null);
      if (match && query.trim()) void switchBranch(match.branch);
      else list?.querySelector<HTMLButtonElement>('[data-result]')?.focus();
    } else navigateResults(event, list, 'find-local-branch');
  }
  async function switchBranch(name: string) {
    if (busy) return;
    const checkout = checkoutStore.id;
    if (occupied.has(name)) {
      open = false;
      router.checkout(checkout, 'worktrees');
      return;
    }
    if (checkoutStore.status?.currentRef === 'refs/heads/' + name) {
      open = false;
      return;
    }
    busy = name;
    error = '';
    try {
      await checkoutStore.switchBranch(name);
      if (checkoutStore.id === checkout) open = false;
    }
    catch (cause) { if (checkoutStore.id === checkout) error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = ''; }
    if (error && checkoutStore.id === checkout) {
      await tick();
      (document.getElementById('reviewSwitchChanges') ?? document.getElementById('find-local-branch'))?.focus();
    }
  }
  async function reviewChanges() {
    open = false;
    router.checkout(checkoutStore.id, 'changes');
    await tick();
    document.querySelector<HTMLElement>('.switch-recovery button:not(:disabled)')?.focus();
  }
</script>
<Modal title="Switch branch" popover={true} size="sm" bind:open busy={Boolean(busy)} {error}>
  <SearchInput id="find-local-branch" bind:value={query} label="Find branch" placeholder="Find local branch" onkeydown={navigate} oninput={() => error = ''} />
  <div class="branch-picker" bind:this={list}>
    {#each branches as item (item.ref)}
      {@const current = item.ref === checkoutStore.status?.currentRef}
      {@const path = occupied.get(item.branch)}
      <ActionContextMenu items={branchActions(item, checkoutStore.status?.currentRef, onaction, switchBranch, path && `Checked out at ${path}`)} label={item.name}>
        <button data-result class:selected={current} title={path ? `Checked out at ${path}` : item.branch} disabled={Boolean(busy)} onkeydown={navigate} onclick={() => switchBranch(item.branch)}>
          <span>{item.branch}</span>
          {#if current}<small>Current</small>
          {:else if path}<small>In Worktrees…</small>
          {:else if busy === item.branch}<small>Switching…</small>
          {:else if error || item.ref === checkoutStore.blockedSwitch?.ref}<small>{item.oid.slice(0, 7)}</small>{/if}
        </button>
      </ActionContextMenu>
    {:else}
      <p>{unborn && !query.trim() ? 'No local branches yet. Create the first commit in Local Changes.' : 'No branches match.'}</p>
    {/each}
  </div>
  {#snippet footer()}
    {#if !unborn}
      <Button onclick={() => { open = false; oncreate?.(); }} disabled={Boolean(busy)} variant="ghost">{detached ? 'Create branch at HEAD…' : 'Create branch…'}</Button>
    {/if}
    {#if error && checkoutStore.status?.changedCount}<Button id="reviewSwitchChanges" variant="primary" onclick={reviewChanges}>Review Local Changes</Button>
    {:else if unborn}<Button variant="primary" onclick={reviewChanges} disabled={Boolean(busy)}>Open Local Changes</Button>{/if}
  {/snippet}
</Modal>

<style>
  .branch-picker { grid-template-columns: minmax(0, 1fr); grid-auto-rows: max-content; }
  .branch-picker button { min-width: 0; min-height: 34px; }
  .branch-picker span { overflow-wrap: anywhere; }
  .branch-picker small { flex: none; color: var(--color-muted); }
</style>
