<script lang="ts">
  import { Archive, Plus } from '@lucide/svelte';
  import { BranchworkClient } from '../../api/client';
  import { stashRowKey } from '../../git/stashRows';
  import { copyText } from '../../clipboard';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import type { StashEntry } from '../../types/git';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import StashActionModal from '../../modals/StashActionModal.svelte';

  /** Stashes are listed in place; a row opens its preview, and each write keeps its review. */
  let { onaction }: { onaction: (action: string) => void } = $props();
  let open = $state(false);
  let entries = $state.raw<StashEntry[]>([]);
  const rowKey = $derived(stashRowKey(entries));
  let loading = $state(false);
  let error = $state('');
  let pending = $state<{ action: 'save' | 'apply' | 'pop' | 'drop'; entry?: StashEntry }>();
  let request = 0;

  $effect(() => {
    if (!open) return;
    void checkoutStore.status;
    void load();
  });

  async function load() {
    const generation = ++request;
    loading = true;
    error = '';
    try {
      const result = await new BranchworkClient(checkoutStore.id).stashes();
      if (generation === request) entries = result;
    } catch (cause) {
      if (generation === request) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (generation === request) loading = false;
    }
  }

  function actions(entry: StashEntry): MenuItem[] {
    return [
      { label: 'Preview stash', action: () => onaction(`stashes:${entry.id}`) },
      { label: 'Copy stash object ID', action: () => copyText(entry.id, 'Stash ID') },
      { divider: true, label: '' },
      { label: 'Apply and keep…', action: () => pending = { action: 'apply', entry } },
      { label: 'Apply and remove…', action: () => pending = { action: 'pop', entry } },
      { label: 'Drop stash…', danger: true, action: () => pending = { action: 'drop', entry } },
    ];
  }
</script>

<Disclosure title="Stashes" count={open && !loading && !error ? entries.length : undefined} bind:open>
  {#snippet trailing()}
    <IconButton label="Stash changes" size="sm" disabled={!!checkoutStore.stashUnavailable}
      onclick={() => pending = { action: 'save' }}><Plus size={14} /></IconButton>
  {/snippet}
  {#if error}<p class="empty-inline" role="alert">{error}</p>
  {:else if !entries.length}<p class="empty-inline">{loading ? 'Loading stashes…' : 'No stashes'}</p>{/if}
  {#each entries as entry (rowKey(entry))}
    <ActionContextMenu items={actions(entry)} label={`Actions for ${entry.slot} · ${entry.title}`}>
      <button class="nav-row" title={`${entry.slot} · ${entry.title}`} onclick={() => onaction(`stashes:${entry.id}`)}>
        <Archive size={13} /><span>{entry.title}</span><small>{entry.slot.replace(/^stash@/, '')}</small>
      </button>
    </ActionContextMenu>
  {/each}
</Disclosure>
{#if pending}
  {@const current = pending}
  <StashActionModal bind:open={() => true, next => { if (!next && pending === current) pending = undefined; }}
    entry={current.entry} action={current.action} onapplied={load} />
{/if}
