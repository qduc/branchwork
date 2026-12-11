<script lang="ts">
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import type { StaleTrackingSnapshot } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let remote = $state('origin'); let snapshot = $state<StaleTrackingSnapshot | null>(null); let selected = $state<string[]>([]); let query = $state(''); let loading = $state(false); let busy = $state(false); let error = $state(''); let receipt = $state<string[]>([]);
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load() { loading = true; error = ''; selected = []; receipt = []; try { snapshot = await client.staleTracking(remote); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); snapshot = null; } finally { loading = false; } }
  async function remove() {
    if (!snapshot) return;
    if (selected.length > 100) { error = 'Choose at most 100 tracking references at a time.'; return; }
    busy = true; error = '';
    try { receipt = (await client.staleTracking(remote, snapshot.ticket, selected)).deleted; selected = []; await checkoutStore.refresh(); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Review stale tracking branches" subtitle={checkoutStore.status?.repo} size="lg" bind:open busy={busy || loading} {error}>
  <label>Remote<input bind:value={remote} /></label><Button onclick={load} disabled={loading}>Check remote again</Button><SearchInput bind:value={query} label="Find stale tracking branches" />
  {#if snapshot}<p>{snapshot.refs.length} stale tracking {snapshot.refs.length === 1 ? 'branch' : 'branches'} found.</p><div class="workflow-list">{#each snapshot.refs.filter(item => item.ref.toLowerCase().includes(query.toLowerCase())) as entry}<label><input type="checkbox" bind:group={selected} value={entry.ref} disabled={selected.length >= 100 && !selected.includes(entry.ref)} /><span><strong>{entry.ref.replace('refs/remotes/', '')}</strong>{#if entry.trackedBy.length}<small>Upstream for {entry.trackedBy.join(', ')}</small>{/if}</span></label>{:else}<p class="empty-inline">No stale tracking branches match.</p>{/each}</div>{/if}
  {#if receipt.length}<p role="status">Removed {receipt.length} tracking {receipt.length === 1 ? 'reference' : 'references'}.</p>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Close</Button><Button variant="danger" onclick={remove} disabled={busy || !snapshot || !selected.length}>Remove {selected.length || ''} tracking references</Button>{/snippet}
</Modal>
