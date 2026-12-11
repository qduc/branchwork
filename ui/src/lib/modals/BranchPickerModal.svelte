<script lang="ts">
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
  function actions(name: string) {
    const ref = `refs/heads/${name}`;
    const current = name === checkoutStore.status?.branch;
    return [
      { label: 'Merge into current branch…', disabled: current, action: () => onaction(`merge:${ref}`) },
      { label: 'Rebase current branch onto this branch…', disabled: current, action: () => onaction(`rebase:${ref}`) },
      { label: 'Rename branch…', action: () => onaction(`rename:${ref}`) },
      { label: 'Delete merged branch…', danger: true, disabled: current, action: () => onaction(`delete:${ref}`) }
    ];
  }
</script>
<Modal title="Switch branch" subtitle={checkoutStore.status?.repo} bind:open busy={Boolean(busy)} {error}>
  <SearchInput bind:value={query} label="Find branch" /><div class="branch-picker">{#each checkoutStore.localBranches.filter(name => name.toLowerCase().includes(query.toLowerCase())) as name}<ActionContextMenu items={actions(name)} label={`Actions for ${name}`}><button class:selected={name === checkoutStore.status?.branch} disabled={Boolean(busy)} onclick={() => switchBranch(name)}><span>{name}</span>{#if name === checkoutStore.status?.branch}<small>Current</small>{/if}</button></ActionContextMenu>{:else}<p>No branches match.</p>{/each}</div>
  {#snippet footer()}{#if error && checkoutStore.status?.changedCount}<Button onclick={() => { open = false; router.checkout(checkoutStore.id, 'changes'); }}>Review Local Changes</Button>{/if}<Button onclick={() => { open = false; oncreate?.(); }} disabled={Boolean(busy)} variant="primary">Create branch…</Button><Button onclick={() => open = false} disabled={Boolean(busy)}>Cancel</Button>{/snippet}
</Modal>
