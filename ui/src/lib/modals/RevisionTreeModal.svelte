<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { TreePage } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let ref = $state('HEAD');
  let path = $state('');
  let query = $state('');
  let revision = $state('');
  let entries = $state<TreePage['entries']>([]);
  let next = $state<string | null>(null);
  let cursor = $state<string | null>(null);
  let fileText = $state('');
  let loading = $state(false);
  let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) { ref = checkoutStore.activeCommit?.id || 'HEAD'; path = ''; query = ''; void load(); } });
  async function load(pageCursor = null as string | null) {
    loading = true; error = ''; fileText = ''; cursor = pageCursor;
    try {
      const page = await client.inspect({ op: 'tree', mode: 'page', ref, path, q: query, ...(pageCursor ? { cursor: pageCursor } : {}) }) as unknown as TreePage;
      revision = page.revision; entries = page.entries; next = page.nextCursor;
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); entries = []; }
    finally { loading = false; }
  }
  async function openEntry(entry: TreePage['entries'][number]) {
    if (entry.kind === 'tree') { path = entry.path; query = ''; await load(); return; }
    if (entry.kind !== 'blob') { error = 'Submodule contents belong to another repository.'; return; }
    loading = true; error = '';
    try { fileText = await client.inspect({ op: 'blob', ref: revision, path: entry.path }) as unknown as string; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function up() { path = path.split('/').slice(0, -1).join('/'); await load(); }
</script>
<Modal title="Repository at revision" subtitle={`${checkoutStore.status?.repo ?? ''} · ${revision || ref}`} size="xl" bind:open busy={loading} {error}>
  <div class="inline"><label>Revision<input bind:value={ref} /></label><Button onclick={() => load()} disabled={loading}>Open revision</Button></div>
  <div class="inline">{#if path}<Button onclick={up}>↑ Up</Button>{/if}<code>{path || '/'}</code></div>
  <SearchInput bind:value={query} label="Find files and folders" />
  <Button onclick={() => load()} disabled={loading}>Search</Button>
  <div class="workflow-list">{#each entries as entry}<button class="file" onclick={() => openEntry(entry)}>{entry.kind === 'tree' ? '▸' : '·'} {entry.path.split('/').at(-1)}{entry.kind === 'tree' ? '/' : ''}</button>{:else}<p class="empty-inline">{loading ? 'Loading…' : 'No entries.'}</p>{/each}</div>
  {#if fileText !== ''}<pre class="workflow-preview">{fileText}</pre>{/if}
  <div class="inline">{#if cursor}<Button onclick={() => load(null)} disabled={loading}>First page</Button>{/if}<Button onclick={() => next && load(next)} disabled={!next || loading}>Next page</Button></div>
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
