<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { BranchworkClient } from '../api/client';
  import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false), oncreate }: { open?: boolean; oncreate?: () => void } = $props();
  let query = $state('');
  let busy = $state('');
  let error = $state('');
  async function switchBranch(name: string) {
    busy = name;
    try { await new BranchworkClient(checkoutStore.id).switchBranch(name, checkoutStore.status?.tree); await checkoutStore.refresh(); open = false; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = ''; }
  }
</script>
<Modal title="Switch branch" subtitle={checkoutStore.status?.repo} bind:open busy={Boolean(busy)} {error}>
  <SearchInput bind:value={query} label="Find branch" /><div class="branch-picker">{#each checkoutStore.branches.filter(name => name.toLowerCase().includes(query.toLowerCase())) as name}<button class:selected={name === checkoutStore.status?.branch} disabled={Boolean(busy)} onclick={() => switchBranch(name)}><span>{name}</span>{#if name === checkoutStore.status?.branch}<small>Current</small>{/if}</button>{:else}<p>No branches match.</p>{/each}</div>
  {#snippet footer()}<Button onclick={() => { open = false; oncreate?.(); }} variant="primary">Create branch…</Button><Button onclick={() => open = false}>Cancel</Button>{/snippet}
</Modal>
