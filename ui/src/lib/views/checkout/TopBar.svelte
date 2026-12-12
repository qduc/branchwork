<script lang="ts">
  import { FolderGit2, ChevronDown, ArrowDownUp, GitBranch, HelpCircle, PanelLeft, Plus, RefreshCw, Wifi } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { router } from '../../stores/router.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import NavigationButtons from '../../components/ui/NavigationButtons.svelte';
  import Kbd from '../../components/ui/Kbd.svelte';
  const switchShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';
  let { sidebar, ontoggle, onaction, onswitch, onbranch }: { sidebar: boolean; ontoggle: () => void; onaction: (action: string) => void; onswitch: () => void; onbranch: () => void } = $props();
</script>
<header class="checkout-top">
  <button class="brand-button" onclick={() => router.workspace()}><span class="brand-mark">B</span><strong>Branchwork</strong></button>
  <NavigationButtons />
  <span class="divider"></span>
  <Button id="repo" variant="ghost" onclick={onswitch} title={checkoutStore.status?.repo}>{#snippet icon()}<FolderGit2 size={16} />{/snippet}{checkoutStore.status?.repo ?? 'Loading…'}{#snippet trailing()}<Kbd>{switchShortcut}</Kbd>{/snippet}</Button>
  <Button id="current" variant="ghost" onclick={onbranch} title={checkoutStore.status?.branch}>{#snippet icon()}<GitBranch size={15} />{/snippet}{checkoutStore.status?.branch ?? 'Loading…'}{#snippet trailing()}<ChevronDown size={13} />{/snippet}</Button>
  <IconButton label="New branch" size="sm" onclick={() => onaction('create-branch')}><Plus size={14} /></IconButton>
  {#if checkoutStore.progress}<span class="transfer"><Wifi size={13} /><span class="transfer-label">{checkoutStore.progress.message}</span></span>{/if}
  <div class="top-utilities">
    <Button variant="ghost" onclick={() => onaction('network:sync')}>{#snippet icon()}<ArrowDownUp size={14} />{/snippet}{checkoutStore.progress?.state === 'active' ? 'Working…' : 'Sync'}</Button>
    <IconButton id="refresh" label="Refresh checkout" onclick={() => checkoutStore.refresh()}><RefreshCw size={15} class={checkoutStore.loading ? 'spinning' : ''} /></IconButton>
    <IconButton label={sidebar ? 'Hide sidebar' : 'Show sidebar'} onclick={ontoggle}><PanelLeft size={15} /></IconButton>
    <IconButton label="Keyboard shortcuts" onclick={() => onaction('shortcuts')}><HelpCircle size={15} /></IconButton>
  </div>
</header>
