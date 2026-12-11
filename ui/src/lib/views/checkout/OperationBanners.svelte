<script lang="ts">
  import { AlertTriangle } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import Button from '../../components/ui/Button.svelte';
  let { onaction }: { onaction: (action: string) => void } = $props();
</script>
{#if checkoutStore.error}<div class="operation-banner error"><AlertTriangle size={15} /><span>{checkoutStore.error}</span><Button size="sm" onclick={() => checkoutStore.refresh()}>Retry</Button></div>{/if}
{#if checkoutStore.action?.operation}<div class="operation-banner warning"><AlertTriangle size={15} /><span>An operation is in progress: {checkoutStore.action.operation}</span><Button size="sm" onclick={() => onaction('recovery')}>Review recovery</Button></div>{/if}
{#if checkoutStore.status?.branch === 'Detached HEAD'}<div class="operation-banner warning"><AlertTriangle size={15} /><span>Detached HEAD — commits are not on a branch.</span><Button size="sm" onclick={() => onaction('create-branch')}>Create branch</Button></div>{/if}
