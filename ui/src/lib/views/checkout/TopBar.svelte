<script lang="ts">
  import { GitBranch, HelpCircle, PanelLeft, Plus, RefreshCw, Wifi } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { router } from '../../stores/router.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Kbd from '../../components/ui/Kbd.svelte';
  const switchShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';
  let { onaction, onswitch, onbranch }: { onaction: (action: string) => void; onswitch: () => void; onbranch: () => void } = $props();
</script>
<header class="checkout-top">
  <button class="brand-button" onclick={() => router.workspace()}><span class="brand-mark">B</span><strong>Branchwork</strong></button>
  <span class="divider"></span>
  <Button id="repo" variant="ghost" onclick={onswitch} title={checkoutStore.status?.repo}>{#snippet icon()}<GitBranch size={14} />{/snippet}{checkoutStore.status?.repo ?? 'Loading…'}{#snippet trailing()}<Kbd>{switchShortcut}</Kbd>{/snippet}</Button>
  <Button id="current" variant="ghost" onclick={onbranch} title={checkoutStore.status?.branch}>{checkoutStore.status?.branch ?? 'Loading…'}</Button>
  <IconButton label="New branch" size="sm" onclick={() => onaction('create-branch')}><Plus size={14} /></IconButton>
  {#if checkoutStore.progress}<span class="transfer"><Wifi size={13} /><span class="transfer-label">{checkoutStore.progress.message}</span></span>{/if}
  <div class="top-utilities">
    <Button variant="ghost" onclick={() => onaction('network:sync')}>{checkoutStore.progress?.state === 'active' ? 'Working…' : 'Sync'}</Button>
    <IconButton id="refresh" label="Refresh checkout" onclick={() => checkoutStore.refresh()}><RefreshCw size={15} class={checkoutStore.loading ? 'spinning' : ''} /></IconButton>
    <IconButton label={preferences.drawerCollapsed ? 'Show sidebar' : 'Hide sidebar'} onclick={() => preferences.setDrawerCollapsed(!preferences.drawerCollapsed)}><PanelLeft size={15} /></IconButton>
    <IconButton label="Keyboard shortcuts" onclick={() => onaction('shortcuts')}><HelpCircle size={15} /></IconButton>
  </div>
</header>
