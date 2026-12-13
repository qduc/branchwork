<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { plural } from '../text';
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

<Modal title="Review stale tracking branches" subtitle={`${checkoutStore.status?.repo ?? ''} · ${initialRemote}`} bind:open busy={busy || loading} {error}>
  {#if receipt.length}<Verdict tone="ok">Removed {plural(receipt.length, 'tracking reference')}</Verdict>{/if}
  {#if snapshot}
    {#if snapshot.refs.length > 8}<SearchInput bind:value={query} label="Find stale tracking branches" />{/if}
    <div class="workflow-list">
      {#each snapshot.refs.filter(item => item.ref.toLowerCase().includes(query.toLowerCase())) as entry (entry.ref)}
        <label>
          <input type="checkbox" bind:group={selected} value={entry.ref} disabled={busy || (selected.length >= 100 && !selected.includes(entry.ref))} />
          <span><strong>{entry.ref.replace('refs/remotes/', '')}</strong>{#if entry.trackedBy.length}<small>Upstream for {entry.trackedBy.join(', ')}</small>{/if}</span>
        </label>
      {:else}
        <p class="empty-inline">{snapshot.refs.length ? 'No stale tracking branches match.' : `No stale tracking branches on ${initialRemote}.`}</p>
      {/each}
    </div>
    {#if snapshot.refs.length && !receipt.length}<Verdict tone="info">These branches no longer exist on {initialRemote}</Verdict>{/if}
  {:else if loading}<Verdict tone="busy">Checking {initialRemote}…</Verdict>{/if}
  {#snippet utility()}
    <Button variant="ghost" onclick={load} disabled={busy || loading}>Check remote again</Button>
  {/snippet}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Close</Button>
    <Button variant="danger" onclick={remove} disabled={busy || loading || !snapshot || !selected.length}>Remove {selected.length ? plural(selected.length, 'reference') : 'references'}</Button>
  {/snippet}
</Modal>
