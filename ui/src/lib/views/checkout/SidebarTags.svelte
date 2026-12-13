<script lang="ts">
  import { Plus, Tag } from '@lucide/svelte';
  import { BranchworkClient } from '../../api/client';
  import { tagActions } from '../../git/tagActions';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import type { TagItem } from '../../types/git';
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
</script>

<Disclosure title="Tags" count={open && !loading && !error ? total : undefined} bind:open>
  {#snippet trailing()}<IconButton label="Create tag" size="sm" onclick={() => onaction('tag')}><Plus size={14} /></IconButton>{/snippet}
  {#if error}<p class="empty-inline" role="alert">{error}</p>
  {:else if !tags.length}<p class="empty-inline">{loading ? 'Loading tags…' : 'No tags yet'}</p>{/if}
  {#each tags as tag (tag.name)}
    <ActionContextMenu items={tagActions(tag, onaction)} label={`Actions for tag ${tag.name}`}>
      <button class="nav-row" title={tag.subject ?? tag.name} aria-disabled={!tag.id}
        onclick={() => { if (tag.id) onaction(`show-commit:${tag.id}`); }}>
        <Tag size={13} /><span>{tag.name}</span>{#if tag.id}<small>{tag.id.slice(0, 7)}</small>{/if}
      </button>
    </ActionContextMenu>
  {/each}
  {#if total > tags.length}<Button variant="ghost" size="sm" onclick={() => onaction('tags')}>All {total} tags…</Button>{/if}
</Disclosure>
