<script lang="ts">
  import { GitBranch, GitFork, HardDrive, Plus, Tag, Archive } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { toasts } from '../../stores/toast.svelte';
  import { router } from '../../stores/router.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Button from '../../components/ui/Button.svelte';
  let { onaction }: { onaction: (action: string) => void } = $props();
  let branchOpen = $state(true);
  let tagsOpen = $state(false);
  let stashOpen = $state(false);
  let pinned = $derived(checkoutStore.localBranches.filter(name => name.startsWith(checkoutStore.status?.branch ?? '')));
  function switchBranch(name: string) {
    const checkout = checkoutStore.id;
    void checkoutStore.switchBranch(name).catch(error => {
      if (checkoutStore.id === checkout) toasts.notifyError(error);
    });
  }
</script>
<aside class="explorer-sidebar">
  <Disclosure title="Branches" count={checkoutStore.localBranches.length} bind:open={branchOpen}>
    <div class="branch-list">{#each pinned as name}<button class="nav-row" class:selected={name === checkoutStore.status?.branch} onclick={() => switchBranch(name)}>{#if name === checkoutStore.status?.branch}<GitBranch size={14} />{:else}<GitFork size={14} />{/if}<span>{name}</span></button>{/each}{#if checkoutStore.localBranches.length !== pinned.length}<button class="nav-row" onclick={() => onaction('branch-picker')}>Show all branches…</button>{/if}</div>
    <Button variant="ghost" size="sm" onclick={() => onaction('create-branch')}>{#snippet icon()}<Plus size={13} />{/snippet}New branch</Button>
  </Disclosure>
  <Disclosure title="Tags" bind:open={tagsOpen}><Button variant="ghost" size="sm" onclick={() => onaction('tags')}>Manage tags…</Button></Disclosure>
  <Disclosure title="Stashes" bind:open={stashOpen}><Button variant="ghost" size="sm" onclick={() => onaction('stashes')}>Review stashes…</Button></Disclosure>
  <Button variant="ghost" size="sm" onclick={() => onaction('cleanup')}>Clean up merged branches…</Button>
  <div class="sidebar-bottom">
    <Disclosure title="Repositories" open><div class="branch-list">{#each workspaceStore.repos as repo}<button class="nav-row" class:selected={repo.id === checkoutStore.id} onclick={() => router.checkout(repo.id)}><HardDrive size={14} /><span>{repo.name}</span></button>{/each}</div><Button variant="ghost" size="sm" onclick={() => router.workspace()}>Workspace overview…</Button></Disclosure>
  </div>
</aside>
