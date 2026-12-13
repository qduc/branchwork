<script lang="ts">
  import { Plus, Tag } from '@lucide/svelte';
  import { BranchworkClient } from '../../api/client';
  import { copyText } from '../../clipboard';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import type { TagItem } from '../../types/git';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';

  /** The newest tags are listed in place; search, sort and paging stay in the full Tags list. */
  const shown = 10;
  let { onaction }: { onaction: (action: string) => void } = $props();
  let open = $state(false);
  let tags = $state.raw<TagItem[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let error = $state('');
  let request = 0;

  $effect(() => {
    if (!open) return;
    // Any completed refresh replaces the status object, so new or deleted tags appear.
    void checkoutStore.status;
    void load(new BranchworkClient(checkoutStore.id));
  });

  async function load(client: BranchworkClient) {
    const generation = ++request;
    loading = true;
    error = '';
    try {
      const page = await client.tags({ sort: 'recent', offset: 0 });
      if (generation !== request || page.changed) return;
      tags = page.items.slice(0, shown);
      total = page.total;
    } catch (cause) {
      if (generation === request) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (generation === request) loading = false;
    }
  }

  function actions({ id, name }: TagItem): MenuItem[] {
    const reason = id ? undefined : 'This tag does not point to a commit.';
    return [
      { label: 'Open tagged commit', disabled: !id, reason, action: () => onaction(`show-commit:${id}`) },
      { label: 'Browse tagged tree', disabled: !id, reason, action: () => onaction(`tree:${id}`) },
      { label: 'Copy tag name', action: () => copyText(name, 'Tag name') },
      { divider: true, label: '' },
      { label: 'Create branch from tag…', disabled: !id, reason, action: () => onaction(`create-branch:${id}`) },
    ];
  }
</script>

<Disclosure title="Tags" count={open && !loading && !error ? total : undefined} bind:open>
  {#snippet trailing()}<IconButton label="Create tag" size="sm" onclick={() => onaction('tag')}><Plus size={14} /></IconButton>{/snippet}
  {#if error}<p class="empty-inline" role="alert">{error}</p>
  {:else if !tags.length}<p class="empty-inline">{loading ? 'Loading tags…' : 'No tags yet'}</p>{/if}
  {#each tags as tag (tag.name)}
    <ActionContextMenu items={actions(tag)} label={`Actions for tag ${tag.name}`}>
      <button class="nav-row" title={tag.subject ?? tag.name} aria-disabled={!tag.id}
        onclick={() => { if (tag.id) onaction(`show-commit:${tag.id}`); }}>
        <Tag size={13} /><span>{tag.name}</span>{#if tag.id}<small>{tag.id.slice(0, 7)}</small>{/if}
      </button>
    </ActionContextMenu>
  {/each}
  {#if total > tags.length}<Button variant="ghost" size="sm" onclick={() => onaction('tags')}>All {total} tags…</Button>{/if}
</Disclosure>
