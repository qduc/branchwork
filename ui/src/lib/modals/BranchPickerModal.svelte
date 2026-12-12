<script lang="ts">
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
  async function switchBranch(name: string) {
    const checkout = checkoutStore.id;
    busy = name;
    error = '';
    try {
      await checkoutStore.switchBranch(name);
      if (checkoutStore.id === checkout) open = false;
    }
    catch (cause) { if (checkoutStore.id === checkout) error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = ''; }
  }
  const branches = $derived(checkoutStore.action?.branches?.filter(item =>
    item.kind === 'local' && item.branch.toLowerCase().includes(query.toLowerCase())
  ) ?? []);
</script>
<Modal title="Switch branch" subtitle={checkoutStore.status?.repo} bind:open busy={Boolean(busy)} {error}>
  <SearchInput bind:value={query} label="Find branch" />
  <div class="branch-picker">
    {#each branches as item (item.ref)}
      <ActionContextMenu items={branchActions(item, checkoutStore.status?.currentRef, onaction, switchBranch)} label={item.name}>
        <button class:selected={item.branch === checkoutStore.status?.branch} disabled={Boolean(busy)} onclick={() => switchBranch(item.branch)}>
          <span>{item.branch}</span>
          {#if item.branch === checkoutStore.status?.branch}<small>Current</small>{/if}
        </button>
      </ActionContextMenu>
    {:else}<p>No branches match.</p>{/each}
  </div>
  {#snippet footer()}{#if error && checkoutStore.status?.changedCount}<Button onclick={() => { open = false; router.checkout(checkoutStore.id, 'changes'); }}>Review Local Changes</Button>{/if}<Button onclick={() => { open = false; oncreate?.(); }} disabled={Boolean(busy)} variant="primary">Create branch…</Button><Button onclick={() => open = false} disabled={Boolean(busy)}>Cancel</Button>{/snippet}
</Modal>
