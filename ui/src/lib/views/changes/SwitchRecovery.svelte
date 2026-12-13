<script lang="ts">
  import { tick } from 'svelte';
  import { GitBranch, X } from '@lucide/svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import StashActionModal from '../../modals/StashActionModal.svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { toasts } from '../../stores/toast.svelte';

  let { onaction, pending }: { onaction: (action: string) => void; pending: boolean } = $props();
  let stashing = $state(false);
  let switching = $state(false);
  const target = $derived(checkoutStore.blockedSwitch);
  const branch = $derived(checkoutStore.action?.branches?.find(item => item.ref === target?.ref));
  const moved = $derived(!branch || branch.oid !== target?.oid);
  const disabled = $derived(pending || switching || checkoutStore.loading || checkoutStore.busy || !!checkoutStore.action?.operation);

  async function retry() {
    if (!target || disabled) return;
    if (moved) { onaction('branch-picker'); return; }
    const id = checkoutStore.id;
    switching = true;
    try {
      await checkoutStore.switchBranch(target.branch);
    } catch (error) {
      if (id === checkoutStore.id) toasts.notifyError(error);
    } finally {
      switching = false;
      await tick();
      if (id === checkoutStore.id) document.getElementById(target ? 'retrySwitch' : 'current')?.focus();
    }
  }

  async function saved() {
    stashing = false;
    await tick();
    document.getElementById('retrySwitch')?.focus();
  }
</script>

{#if target}
  <div class="operation-banner switch-recovery">
    <GitBranch size={15} />
    <span role="status" title={target.branch}>
      {moved ? 'Branch changed or unavailable' : 'Switch pending'} · <strong>{target.branch}</strong> · {target.oid.slice(0, 7)}
    </span>
    {#if checkoutStore.status?.changedCount && !moved}
      <Button size="sm" disabled={disabled} onclick={() => stashing = true}>Stash changes…</Button>
    {/if}
    <Button id="retrySwitch" size="sm" disabled={disabled} onclick={retry}>
      {switching ? 'Switching…' : moved ? 'Review branches…' : 'Retry switch'}
    </Button>
    <IconButton size="sm" label="Dismiss pending switch" disabled={switching} onclick={() => {
      checkoutStore.blockedSwitch = undefined;
      document.getElementById('current')?.focus();
    }}><X size={14}/></IconButton>
  </div>
  {#if stashing}
    <StashActionModal bind:open={stashing} action="save" onapplied={saved} />
  {/if}
{/if}

<style>
  .switch-recovery { flex-wrap: wrap; }
  .switch-recovery > span { min-width: min(100%, 160px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
