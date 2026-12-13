<script lang="ts">
  import { tick } from 'svelte';
  import { tagActions } from '../git/tagActions';
  import { navigateResults } from './resultNavigation';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import ActionContextMenu from '../components/ui/ActionContextMenu.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { TagItem, TagsPageResponse } from '../types/git';

  let { open = $bindable(false), oncreate, onopencommit, onaction }: {
    open?: boolean;
    oncreate: () => void;
    onopencommit: (id: string) => void;
    onaction: (action: string) => void;
  } = $props();
  let data = $state<Exclude<TagsPageResponse, { changed: true }> | null>(null);
  let query = $state('');
  let sort = $state('recent');
  let loading = $state(false);
  let error = $state('');
  const pageSize = 50;
  const client = $derived(new BranchworkClient(checkoutStore.id));
  let request = 0;
  let list = $state<HTMLDivElement>();

  function navigate(event: KeyboardEvent) {
    if (loading || event.isComposing || !data) return;
    if (event.key === 'Enter' && event.currentTarget instanceof HTMLInputElement) {
      event.preventDefault();
      const match = data.exact ?? (data.matches === 1 ? data.items[0] : null);
      if (match?.id && query.trim()) openCommit(match.id);
      else list?.querySelector<HTMLButtonElement>('[data-result]')?.focus();
    } else navigateResults(event, list, 'find-tags');
  }

  async function page(offset: number) {
    await load(offset);
    await tick();
    if (!loading) (list?.querySelector<HTMLButtonElement>('[data-result]') ?? document.getElementById('find-tags'))?.focus();
  }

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

  function openCommit(id: string | null) {
    if (!id) return;
    open = false;
    onopencommit(id);
  }
</script>

{#snippet tagRow(tag: TagItem)}
  <ActionContextMenu items={tagActions(tag, onaction, openCommit)} label={`Actions for tag ${tag.name}`}>
    <button data-result class="tag-row" aria-keyshortcuts="Shift+F10" aria-disabled={!tag.id} onkeydown={navigate} onclick={() => openCommit(tag.id)}>
      <strong>{tag.name}</strong> {#if tag.id}<code>{tag.id.slice(0, 12)}</code>{:else}<span>No commit</span>{/if}
    </button>
  </ActionContextMenu>
{/snippet}

<Modal title="Tags" subtitle={checkoutStore.repositoryLabel} bind:open {error}>
  <SearchInput id="find-tags" bind:value={query} label="Find tags" placeholder="Find tag" onkeydown={navigate} />
  <label>Sort tags<select bind:value={sort}>
    <option value="recent">Recently created</option>
    <option value="version">Version, newest first</option>
    <option value="name">Tag name</option>
  </select></label>
  {#if loading}
    <p class="empty-inline">Loading tags…</p>
  {:else if data}
    <div class="workflow-list" bind:this={list}>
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
        <Button onclick={() => page((data?.offset ?? 0) - pageSize)} disabled={!data.offset}>Previous</Button>
        <span>{data.offset + 1}–{data.offset + data.items.length} of {data.matches}</span>
        <Button onclick={() => page((data?.offset ?? 0) + pageSize)} disabled={data.offset + pageSize >= data.matches}>Next</Button>
      </div>
    {/if}
  {:else if error}
    <Button onclick={() => page(0)}>Retry</Button>
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false}>Close</Button>
    <Button variant="primary" onclick={oncreate}>Create tag…</Button>
  {/snippet}
</Modal>

<style>
  .workflow-list { grid-template-columns: minmax(0, 1fr); grid-auto-rows: max-content; }
  .tag-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 8px; min-width: 0; text-align: left; border-radius: 4px; }
  .tag-row:hover { background: var(--color-selection); }
  .tag-row strong { overflow-wrap: anywhere; font-weight: 500; }
  .tag-row code, .tag-row span { flex: none; color: var(--color-muted); font-size: 12px; }
</style>
