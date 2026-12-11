<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { TagItem, TagsPageResponse } from '../types/git';

  let { open = $bindable(false), oncreate, onopencommit }: { open?: boolean; oncreate: () => void; onopencommit: (id: string) => void } = $props();
  let data = $state<Exclude<TagsPageResponse, { changed: true }> | null>(null);
  let query = $state('');
  let sort = $state('recent');
  let loading = $state(false);
  let error = $state('');
  const pageSize = 50;
  const client = $derived(new BranchworkClient(checkoutStore.id));
  let request = 0;

  $effect(() => {
    if (!open) return;
    const search = { q: query, sort };
    const tagClient = client;
    const timer = setTimeout(() => load(0, search, tagClient), 160);
    data = null;
    loading = true;
    return () => {
      clearTimeout(timer);
      request++;
    };
  });

  async function load(offset: number, search = { q: query, sort }, tagClient = client) {
    const generation = ++request;
    const version = offset ? data?.version : undefined;
    loading = true;
    error = '';
    try {
      let result = await tagClient.tags({ ...search, offset, version });
      if (generation !== request) return;
      if (result.changed) result = await tagClient.tags({ ...search, offset: 0 });
      if (generation === request && !result.changed) data = result;
    } catch (cause) {
      if (generation === request) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (generation === request) loading = false;
    }
  }
</script>

{#snippet tagRow(tag: TagItem)}
  {#if tag.id}
    {@const id = tag.id}
    <button onclick={() => { open = false; onopencommit(id); }}><strong>{tag.name}</strong> <code>{id.slice(0, 12)}</code></button>
  {:else}
    <p><strong>{tag.name}</strong> <span>No commit</span></p>
  {/if}
{/snippet}

<Modal title="Tags" subtitle={checkoutStore.status?.repo} bind:open {error}>
  <SearchInput bind:value={query} label="Find tags" />
  <label>Sort tags<select bind:value={sort}>
    <option value="recent">Recently created</option>
    <option value="version">Version, newest first</option>
    <option value="name">Tag name</option>
  </select></label>
  {#if loading}
    <p class="empty-inline">Loading tags…</p>
  {:else if data}
    <div class="workflow-list">
      {#if data.exact && !data.items.some(tag => tag.name === data?.exact?.name)}
        {@render tagRow(data.exact)}
      {/if}
      {#each data.items as tag (tag.name)}
        {@render tagRow(tag)}
      {:else}
        <p class="empty-inline">{query.trim() ? 'No matching tags.' : 'No tags yet.'}</p>
      {/each}
    </div>
    {#if data.matches > pageSize}
      <div class="inline">
        <Button onclick={() => load((data?.offset ?? 0) - pageSize)} disabled={!data.offset}>Previous</Button>
        <span>{data.offset + 1}–{data.offset + data.items.length} of {data.matches}</span>
        <Button onclick={() => load((data?.offset ?? 0) + pageSize)} disabled={data.offset + pageSize >= data.matches}>Next</Button>
      </div>
    {/if}
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false}>Close</Button>
    <Button variant="primary" onclick={oncreate}>Create tag…</Button>
  {/snippet}
</Modal>
