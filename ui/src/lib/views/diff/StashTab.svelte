<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import StashActionModal from '../../modals/StashActionModal.svelte';
  import type { StashEntry } from '../../types/git';
  let { initial }: { initial?: string } = $props();
  let entries = $state<StashEntry[]>([]);
  let selected = $state<StashEntry | null>(null);
  let files = $state<Array<{path: string; status: string; source?: string}>>([]);
  let patch = $state('');
  let query = $state('');
  let loading = $state(false);
  let error = $state('');
  let actionOpen = $state(false);
  let action = $state<'save' | 'apply' | 'pop' | 'drop'>('apply');
  let actionEntry = $state<StashEntry>();
  let client: BranchworkClient;
  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    void load();
  });
  async function load() {
    loading = true; error = '';
    const previous = selected ?? (initial ? { id: initial, slot: '', title: '' } : null);
    selected = null; files = []; patch = '';
    try {
      entries = await client.stashes();
      const entry = entries.find(row => row.id === previous?.id && row.slot === previous?.slot)
        ?? entries.find(row => row.id === previous?.id) ?? entries[0];
      if (entry) {
        selected = entry;
        files = (await client.stashFiles(entry.id)).files;
      }
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  async function choose(entry: StashEntry) {
    if (loading || actionOpen) return;
    selected = entry; loading = true; error = ''; files = []; patch = '';
    try { files = (await client.stashFiles(entry.id)).files; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); files = []; }
    finally { loading = false; }
  }
  async function filePatch(file: {path: string; source?: string}) {
    if (!selected || loading || actionOpen) return;
    loading = true; error = ''; patch = '';
    try { patch = await client.stashFilePatch(selected.id, file.path, file.source || 'tracked'); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  function act(value: typeof action, entry = selected) {
    if (loading || actionOpen || client.checkout !== checkoutStore.id || (value !== 'save' && !entry)) return;
    action = value;
    actionEntry = value === 'save' ? undefined : entry ?? undefined;
    actionOpen = true;
  }

  function stashActions(entry: StashEntry): MenuItem[] {
    const reason = loading || actionOpen ? 'Wait for the current stash action to finish.' : undefined;
    const disabled = !!reason;
    return [
      { label: 'Preview stash', action: () => void choose(entry), disabled, reason },
      { label: 'Copy stash object ID', action: async () => {
        try { await navigator.clipboard.writeText(entry.id); }
        catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
      } },
      { divider: true, label: '' },
      { label: 'Apply and keep…', action: () => act('apply', entry), disabled, reason },
      { label: 'Apply and remove…', action: () => act('pop', entry), disabled, reason },
      { label: 'Drop stash…', action: () => act('drop', entry), disabled, reason, danger: true },
    ];
  }
</script>
<Modal title="Stash preview" subtitle={selected ? `${selected.slot} · ${selected.title}` : checkoutStore.status?.repo} inline={true} size="fullscreen" busy={loading} {error}>
  <SearchInput bind:value={query} label="Find stashes" />
  <div class="inline">
    {#each entries.filter(entry => `${entry.title} ${entry.slot} ${entry.id}`.toLowerCase().includes(query.toLowerCase())) as entry (`${entry.slot}:${entry.id}`)}
      <ActionContextMenu items={stashActions(entry)} label={`Actions for ${entry.slot} · ${entry.title}`}>
        <button type="button" class="button md" class:primary={selected?.slot === entry.slot} class:secondary={selected?.slot !== entry.slot}
          aria-haspopup="menu" aria-disabled={loading || actionOpen} aria-pressed={selected?.slot === entry.slot}
          onclick={() => choose(entry)}>{entry.slot} · {entry.title}</button>
      </ActionContextMenu>
    {/each}
  </div>
  {#if selected}<div class="workflow-list">{#each files as file}<button class="stash-file" disabled={loading} onclick={() => filePatch(file)}>
    <span>{file.status}</span><code>{file.path}</code>{#if file.source}<small>{file.source}</small>{/if}
  </button>{:else}<p class="empty-inline">{loading ? 'Loading stash files…' : 'No changes in this stash.'}</p>{/each}</div>{:else if !loading}<p>No saved stashes.</p>{/if}
  {#if patch}<pre class="workflow-preview">{patch}</pre>{/if}
  {#snippet utility()}<Button variant="ghost" onclick={() => act('save')} disabled={loading || !checkoutStore.status?.changedCount}>Stash changes…</Button><Button variant="ghost" onclick={() => act('drop')} disabled={loading || !selected}>Drop…</Button>{/snippet}
  {#snippet footer()}<Button onclick={() => act('pop')} disabled={loading || !selected}>Apply and remove…</Button><Button onclick={() => act('apply')} variant="primary" disabled={loading || !selected}>Apply and keep…</Button>{/snippet}
</Modal>
{#if actionOpen && (actionEntry || action === 'save')}<StashActionModal bind:open={actionOpen} entry={actionEntry} {action} onapplied={load} />{/if}

<style>
  .stash-file {
    display: grid;
    grid-template-columns: 1.5em minmax(0, 1fr) auto;
    align-items: baseline;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 6px;
    text-align: left;
  }
  .stash-file:hover { background: var(--color-selection); }
  .stash-file code { overflow-wrap: anywhere; }
  .stash-file small { color: var(--color-muted); }
</style>
