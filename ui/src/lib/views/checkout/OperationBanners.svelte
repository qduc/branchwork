<script lang="ts">
  import { AlertTriangle } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { defaultView, router } from '../../stores/router.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { scrollable } from '../../components/ui/scrollable';
  import { plural } from '../../text';
  let { onaction }: { onaction: (action: string) => void } = $props();
  const operation = $derived(checkoutStore.action?.operation);
  const count = $derived(checkoutStore.action?.conflicts?.length ?? 0);
  const branch = $derived(checkoutStore.action?.rebasing);
  const inRecovery = $derived(router.route.page === 'checkout' &&
    (router.route.initialView ?? defaultView(router.route.checkoutId)) === 'recovery');
</script>
{#if checkoutStore.error}
  <div class="operation-banner error" class:unavailable={!checkoutStore.status}>
    <AlertTriangle size={15} />
    <div role="alert" use:scrollable={checkoutStore.error}>
      <strong>{checkoutStore.status ? 'Could not refresh. Showing the last known state.' : 'Could not open this checkout.'}</strong>
      <p>{checkoutStore.error}</p>
    </div>
    <Button size="sm" onclick={() => router.workspace()}>Workspace</Button>
    <Button size="sm" variant="primary" disabled={checkoutStore.loading} onclick={() => checkoutStore.refresh()}>Retry</Button>
  </div>
{:else if operation}
  <div class="operation-banner warning">
    <AlertTriangle size={15} />
    <span role="status">{operation[0].toUpperCase() + operation.slice(1)} in progress{#if typeof branch === 'string'}{' on '}<strong title={branch}>{branch}</strong>{/if}{#if count}{' · '}{plural(count, 'conflicted file')}{/if}</span>
    {#if !inRecovery}
      <Button id="reviewRecovery" size="sm" onclick={() => onaction('recovery')}>Review recovery</Button>
    {/if}
  </div>
{:else if checkoutStore.status?.branch === 'Detached HEAD'}
  <div class="operation-banner warning">
    <AlertTriangle size={15} />
    <span role="status">Detached HEAD — commits are not on a branch.</span>
    <Button size="sm" onclick={() => onaction('create-branch')}>Create branch</Button>
  </div>
{/if}

<style>
  .operation-banner > span { display:flex; min-width:0; white-space:pre; color:var(--color-text); }
  .warning strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  @media (max-width:520px) {
    .operation-banner > span { display:block; white-space:normal; overflow-wrap:anywhere; }
  }
  .error [role=alert] { flex:1; min-width:0; overflow-wrap:anywhere; max-height:30vh; overflow:auto }
  .error p { color:var(--color-text); white-space:pre-wrap }
  .error :global(.button:not(.primary)) { color:var(--color-text) }
  .unavailable { align-self:center; margin:auto; max-width:min(600px,95vw); padding:16px; border-radius:8px }
</style>
