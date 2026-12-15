<script lang="ts">
  import { FolderGit2, ChevronDown, ArrowDownUp, GitBranch, HelpCircle, PanelLeft, Plus, RefreshCw, Wifi } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { router } from '../../stores/router.svelte';
  import { copyText } from '../../clipboard';
  import { branchActions } from '../../git/branchActions';
  import { repositoryLocationActions } from '../../git/repositoryActions';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import Button from '../../components/ui/Button.svelte';
  import FileMenu from '../../components/ui/FileMenu.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import NavigationButtons from '../../components/ui/NavigationButtons.svelte';
  import Kbd from '../../components/ui/Kbd.svelte';
  const switchShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';
  let { sidebar, ontoggle, onaction, onswitch, onbranch }: { sidebar: boolean; ontoggle: () => void; onaction: (action: string) => void; onswitch: () => void; onbranch: () => void } = $props();
  const unavailable = $derived(!!checkoutStore.error);
  const repository = $derived(checkoutStore.repository);
  const path = $derived(repository.path);
  const name = $derived(repository.label ?? (unavailable ? 'Switch repository' : 'Loading…'));
  const distinct = $derived(repository.name !== repository.label);
  const branch = $derived(checkoutStore.status?.branch ?? (unavailable ? 'Unavailable' : 'Loading…'));
  const repositoryItems: MenuItem[] = $derived([
    { label: 'Switch repository…', action: onswitch },
    { label: 'Open Log', action: () => router.checkout(checkoutStore.id, 'history'), disabled: unavailable },
    { label: 'Open Local Changes', action: () => router.checkout(checkoutStore.id, 'changes'), disabled: unavailable },
    { label: 'Refresh checkout', action: () => checkoutStore.refresh(true) },
    ...(path ? repositoryLocationActions(checkoutStore.id, path, unavailable) : []),
    { divider: true, label: '' },
    { label: 'Stash changes…', action: () => onaction('save-stash'), disabled: !!checkoutStore.stashUnavailable, reason: checkoutStore.stashUnavailable },
  ]);
  const branchItems = $derived.by(() => {
    const { currentRef, head } = checkoutStore.status ?? {};
    const current = checkoutStore.action?.branches?.find(target => target.ref === currentRef && target.oid === head);
    const items: MenuItem[] = [{ label: 'Switch branch…', action: onbranch, disabled: unavailable }];
    if (unavailable) return items;
    if (current) items.push(...branchActions(current, currentRef, onaction, onbranch).filter(item => !item.disabled));
    else {
      if (currentRef) items.push({ label: 'Copy branch name', action: () => copyText(branch, 'Branch name') });
      if (head) items.push({ label: 'New branch from here…', action: () => onaction(`create-branch:${head}`) });
    }
    if (head) items.push({ label: 'Copy commit ID', action: () => copyText(head, 'Commit ID') });
    return items;
  });
</script>
<header class="checkout-top" class:window-header={window.__BRANCHWORK_TITLEBAR__} class:distinct>
  <h1 class="sr-only">{distinct ? path : name} · {branch}</h1>
  <button class="brand-button" aria-label="Branchwork workspace overview" title="Workspace overview" onclick={() => router.workspace()}><span aria-hidden="true" class="brand-mark"></span><strong>Branchwork</strong></button>
  <FileMenu />
  <NavigationButtons />
  <span class="divider"></span>
  <ActionContextMenu label={name} items={repositoryItems}>
    <Button id="repo" variant="ghost" onclick={onswitch} title={path}>{#snippet icon()}<FolderGit2 size={16} />{/snippet}<bdi dir="ltr">{name}</bdi>{#snippet trailing()}<Kbd>{switchShortcut}</Kbd>{/snippet}</Button>
  </ActionContextMenu>
  <ActionContextMenu label={branch} items={branchItems}>
    <Button id="current" disabled={unavailable} variant="ghost" onclick={onbranch} title={branch}>{#snippet icon()}<GitBranch size={15} />{/snippet}{branch}{#snippet trailing()}<ChevronDown size={13} />{/snippet}</Button>
  </ActionContextMenu>
  <IconButton label="New branch" disabled={unavailable} size="sm" onclick={() => onaction('create-branch')}><Plus size={14} /></IconButton>
  {#if checkoutStore.progress}<span class="transfer"><Wifi size={13} /><span class="transfer-label">{checkoutStore.progress.message}</span></span>{/if}
  <div class="top-utilities">
    <Button variant="ghost" onclick={() => onaction('network:sync')} disabled={unavailable}>{#snippet icon()}<ArrowDownUp size={14} />{/snippet}{checkoutStore.progress?.state === 'active' ? 'Working…' : 'Sync'}</Button>
    <IconButton id="refresh" label="Refresh checkout" onclick={() => checkoutStore.refresh(true)}><RefreshCw size={15} class={checkoutStore.loading ? 'spinning' : ''} /></IconButton>
    <IconButton id="toggleSidebar" disabled={unavailable} label={sidebar ? 'Hide sidebar' : 'Show sidebar'} active={sidebar} onclick={ontoggle}><PanelLeft size={15} /></IconButton>
    <IconButton label="Keyboard shortcuts" shortcut="?" onclick={() => onaction('shortcuts')}><HelpCircle size={15} /></IconButton>
  </div>
</header>
