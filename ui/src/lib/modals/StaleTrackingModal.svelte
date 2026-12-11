<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { StaleTrackingSnapshot } from '../types/git';

  let { open = $bindable(false), initialRemote }: { open?: boolean; initialRemote: string } = $props();
  let client: BranchworkClient;
  let snapshot = $state<StaleTrackingSnapshot | null>(null);
  let selected = $state<string[]>([]);
  let query = $state('');
  let loading = $state(true);
  let busy = $state(false);
  let error = $state('');
  let receipt = $state<string[]>([]);

  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    void load();
  });

  async function load() {
    loading = true;
    error = '';
    selected = [];
    snapshot = null;
    try {
      snapshot = await client.staleTracking(initialRemote);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  async function remove() {
    if (!snapshot || busy || loading || !selected.length || client.checkout !== checkoutStore.id) return;
    busy = true;
    error = '';
    try {
      receipt = (await client.staleTracking(snapshot.remote, snapshot.ticket, selected)).deleted;
      if (client.checkout === checkoutStore.id) {
        await checkoutStore.refresh();
        await load();
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      snapshot = null;
    } finally {
      busy = false;
    }
  }
</script>

<Modal title="Review stale tracking branches" subtitle={`${checkoutStore.status?.repo ?? ''} · ${initialRemote}`} size="lg" bind:open busy={busy || loading} {error}>
  <SearchInput bind:value={query} label="Find stale tracking branches" />
  {#if snapshot}
    <p>{snapshot.refs.length} stale tracking {snapshot.refs.length === 1 ? 'branch' : 'branches'} found.</p>
    <div class="workflow-list">
      {#each snapshot.refs.filter(item => item.ref.toLowerCase().includes(query.toLowerCase())) as entry (entry.ref)}
        <label>
          <input type="checkbox" bind:group={selected} value={entry.ref} disabled={busy || (selected.length >= 100 && !selected.includes(entry.ref))} />
          <span><strong>{entry.ref.replace('refs/remotes/', '')}</strong>{#if entry.trackedBy.length}<small>Upstream for {entry.trackedBy.join(', ')}</small>{/if}</span>
        </label>
      {:else}
        <p class="empty-inline">No stale tracking branches match.</p>
      {/each}
    </div>
  {/if}
  {#if receipt.length}<p role="status">Removed {receipt.length} tracking {receipt.length === 1 ? 'reference' : 'references'}.</p>{/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Close</Button>
    <Button onclick={load} disabled={busy || loading}>Check remote again</Button>
    <Button variant="danger" onclick={remove} disabled={busy || loading || !snapshot || !selected.length}>Remove {selected.length || ''} tracking references</Button>
  {/snippet}
</Modal>
