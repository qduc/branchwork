<script lang="ts">
  import { onMount, tick } from 'svelte';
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
  const visible = $derived(snapshot?.refs.filter(item => item.ref.toLowerCase().includes(query.trim().toLowerCase())) ?? []);
  const included = $derived(visible.filter(entry => selected.includes(entry.ref)).map(entry => entry.ref));

  const hiddenCount = $derived(selected.length - included.length);

  function deselectHidden() {
    selected = included;
    document.getElementById('find-stale-tracking')?.focus();
  }

  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    void load();
  });

  async function load() {
    loading = true;
    error = '';
    selected = [];
    query = '';
    snapshot = null;
    try {
      snapshot = await client.staleTracking(initialRemote);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  async function recheck(event: MouseEvent) {
    const dialog = (event.currentTarget as HTMLElement).closest('[role="dialog"]');
    receipt = [];
    await load();
    await tick();
    (dialog?.querySelector<HTMLElement>(error ? '#recheck-remote' : '#find-stale-tracking')
      ?? dialog?.querySelector<HTMLElement>('#close-stale'))?.focus();
  }

  async function remove() {
    if (!snapshot || busy || loading || !included.length || client.checkout !== checkoutStore.id) return;
    busy = true;
    receipt = [];
    error = '';
    try {
      receipt = (await client.staleTracking(snapshot.remote, snapshot.ticket, included)).deleted;
      if (client.checkout === checkoutStore.id) {
        await checkoutStore.refresh();
        window.dispatchEvent(new CustomEvent('branchwork:tracking-removed', { detail: client.checkout }));
        await load();
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      snapshot = null;
    } finally {
      busy = false;
      await tick();
      document.getElementById(error ? 'recheck-remote' : 'close-stale')?.focus();
    }
  }
</script>

<Modal title="Review stale tracking branches" subtitle={`${checkoutStore.repositoryLabel ?? ''} · ${initialRemote}`} bind:open {busy} {error}>
  {#if receipt.length}<Verdict tone="ok">Removed {plural(receipt.length, 'tracking reference')}</Verdict>{/if}
  {#if snapshot}
    {#if snapshot.refs.length > 8}
      <fieldset disabled={busy}>
        <SearchInput id="find-stale-tracking" bind:value={query} label="Find stale tracking branches" />
      </fieldset>
    {/if}
    <div class="workflow-list">
      {#each visible as entry (entry.ref)}
        {@const selectedRef = selected.includes(entry.ref)}
        <label>
          <input type="checkbox" value={entry.ref} checked={selectedRef}
            onchange={event => selected = event.currentTarget.checked ? [...selected, entry.ref] : selected.filter(ref => ref !== entry.ref)}
            disabled={busy || (selected.length >= 100 && !selectedRef)} />
          <span><strong>{entry.ref.replace('refs/remotes/', '')}</strong>{#if entry.trackedBy.length}<small>Upstream for {entry.trackedBy.join(', ')}</small>{/if}</span>
        </label>
      {:else}
        <p class="empty-inline">{snapshot.refs.length ? 'No stale tracking branches match.' : `No stale tracking branches on ${initialRemote}.`}</p>
      {/each}
    </div>
    {#if hiddenCount}
      <div class="hint" role="status">
        Skipping {plural(hiddenCount, 'hidden reference')}.
        <Button size="sm" variant="ghost" onclick={deselectHidden} disabled={busy}>Deselect hidden</Button>
      </div>
    {/if}
    {#if snapshot.refs.length}
      <Verdict tone="info">These branches no longer exist on {initialRemote}
        {#snippet detail()}Only visible checked references will be removed.{#if snapshot && snapshot.refs.length > 100} Choose up to 100.{/if} Local branches are kept.{/snippet}
      </Verdict>
    {/if}
  {:else if loading}<Verdict tone="busy">Checking {initialRemote}…</Verdict>{/if}
  {#snippet utility()}
    <Button id="recheck-remote" variant="ghost" onclick={recheck} disabled={busy || loading}>Check remote again</Button>
  {/snippet}
  {#snippet footer()}
    <Button id="close-stale" onclick={() => open = false} disabled={busy}>Close</Button>
    <Button variant="danger" onclick={remove} disabled={busy || loading || !snapshot || !included.length}>Remove {included.length ? plural(included.length, 'reference') : 'references'}</Button>
  {/snippet}
</Modal>

<style>
  fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
  .workflow-list { grid-template-columns: minmax(0, 1fr); grid-auto-rows: max-content; overflow-wrap: anywhere; }
  label span { min-width: 0; }
</style>
