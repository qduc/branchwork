<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import type { BackupListResponse } from '../../types/git';

  let { onrestore, onopencommit }: { onrestore: (id: string) => void; onopencommit: (id: string) => void } = $props();
  let data = $state<BackupListResponse | null>(null);
  let query = $state('');
  let applied = $state('');
  let page = $state(0);
  let pending = $state<{ page: number; filter: string }>();
  const loading = $derived(!!pending);
  let error = $state('');
  let request = 0;
  let restoring = '';
  const currentId = $props.id();
  const head = $derived(checkoutStore.status?.head);
  const client = $derived(new BranchworkClient(checkoutStore.id));

  $effect(() => {
    // Restoring a backup can save the previous tip while this panel stays mounted.
    head;
    client;
    untrack(() => void load(0, pending?.filter ?? applied));
  });

  function searching(filter: string) {
    return pending?.page === 0 && pending.filter === filter;
  }

  function showAll() {
    query = '';
    if ((applied || pending?.filter) && !searching('')) void load(0, '');
  }

  async function load(next: number, filter = applied) {
    const version = ++request;
    pending = { page: next, filter };
    error = '';
    try {
      const result = await client.getBackups(next, filter);
      if (version !== request) return;
      data = result;
      page = data.page ?? next;
      applied = filter;
    } catch (cause) {
      if (version !== request) return;
      data = null;
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (version === request) pending = undefined;
    }
    if (restoring && restoring === head) {
      restoring = '';
      await tick();
      if (version === request && document.activeElement === document.body) document.getElementById(currentId)?.focus();
    }
  }
</script>

<Modal title="History backups" subtitle="Previous branch tips saved during history rewrites." inline focusOnOpen busy={loading} {error}>
  <form onsubmit={(event) => { event.preventDefault(); if (!searching(query.trim())) void load(0, query.trim()); }}>
    <SearchInput bind:value={query} label="Find history backups" onclear={showAll} placeholder="Subject or commit ID" />
    <Button type="submit" disabled={searching(query.trim())}>Search</Button>
    {#if applied || pending?.filter}<Button onclick={showAll} disabled={searching('')}>Show all</Button>{/if}
  </form>
  <div class="workflow-list" aria-busy={loading}>
    {#each data?.backups ?? [] as backup (backup.id)}
      <section>
        <div><strong>{backup.subject || '(no commit message)'}</strong>
        <code title={backup.id}>{backup.id.slice(0,12)}</code></div>
        <Button id={backup.id === head ? currentId : undefined} disabled={loading} onclick={() => onopencommit(backup.id)}>View commit</Button>
        {#if backup.id === head}
          <span class="row-tag">Current tip</span>
        {:else}
          <Button variant="danger" disabled={loading} onclick={() => { restoring = backup.id; onrestore(backup.id); }}>Reset to this backup…</Button>
        {/if}
      </section>
    {:else}
      {#if !error}<p class="empty-inline" role="status">{loading ? 'Loading…' : applied ? 'No backups match this search.' : 'No history backups yet.'}</p>{/if}
    {/each}
  </div>
  {#if data && (data.pages ?? 1) > 1}
    <div class="inline">
      <Button onclick={() => load(page - 1)} disabled={loading || page === 0}>Previous</Button>
      <span role="status">Page {page + 1} of {data.pages}</span>
      <Button onclick={() => load(page + 1)} disabled={loading || page + 1 >= (data.pages ?? 1)}>Next</Button>
    </div>
  {/if}
</Modal>

<style>
  form, section { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  form :global(.search-input), section > div { min-width: 0; flex: 1 1 190px; }
  section { border-bottom: 1px solid var(--color-line); padding: 10px 0; }
  section > div { display: grid; gap: 3px; overflow-wrap: anywhere; }
  code { color: var(--color-muted); font-size: 12px; }
</style>
