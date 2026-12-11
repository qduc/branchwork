<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { StashEntry } from '../types/git';
  let { open = $bindable(false), onchoose }: { open?: boolean; onchoose?: (entry: StashEntry) => void } = $props();
  let entries = $state<StashEntry[]>([]); let query = $state(''); let loading = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load() { loading = true; error = ''; try { entries = await client.stashes(); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  function choose(entry: StashEntry) { onchoose?.(entry); open = false; }
</script>
<Modal title="Choose a stash" subtitle={checkoutStore.status?.repo} bind:open busy={loading} {error}>
  <SearchInput bind:value={query} label="Find stashes" />
  <div class="workflow-list">{#each entries.filter(entry => `${entry.slot} ${entry.title} ${entry.id}`.toLowerCase().includes(query.toLowerCase())) as entry}<button class="file" onclick={() => choose(entry)}><strong>{entry.title}</strong><small>{entry.slot} · {entry.id.slice(0,10)}</small></button>{:else}<p class="empty-inline">{loading ? 'Loading…' : 'No saved stashes.'}</p>{/each}</div>
  {#snippet footer()}<Button onclick={() => open = false}>Cancel</Button>{/snippet}
</Modal>
