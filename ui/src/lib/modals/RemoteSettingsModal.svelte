<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { NetworkSettings } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let settings = $state<NetworkSettings | null>(null);
  let remote = $state(''); let remoteName = $state(''); let address = $state(''); let kind = $state<'new'|'fetch'|'push'>('new');
  let local = $state(''); let upstream = $state(''); let busy = $state(false); let loading = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load() {
    loading = true; error = '';
    try {
      settings = await client.networkSettings(); local = settings.localBranches.some(branch => branch.ref === settings!.head) ? settings.head : '';
      remote = settings.remotes[0]?.name || ''; syncRemote();
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { loading = false; }
  }
  function syncRemote() {
    const found = settings?.remotes.find(item => item.name === remote);
    kind = found ? 'fetch' : 'new'; remoteName = found?.name || 'origin'; address = found?.fetch[0] || '';
  }
  function syncAddress() {
    const found = settings?.remotes.find(item => item.name === remote);
    address = kind === 'push' ? found?.push[0] || '' : found?.fetch[0] || '';
  }
  async function saveRemote() {
    if (!settings) return; busy = true; error = '';
    try { await client.network({ op: 'save-remote', ticket: settings.ticket, name: remoteName.trim(), kind }, address); await load(); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
  async function fetchRemote() {
    if (!settings || !remote) return; busy = true; error = '';
    try { await client.network({ op: 'fetch-remote', ticket: settings.ticket, name: remote }, ''); await load(); await checkoutStore.refresh(); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
  async function setUpstream() {
    if (!settings) return; busy = true; error = '';
    try { await client.network({ op: 'set-upstream', ticket: settings.ticket, ref: local }, upstream); await load(); await checkoutStore.refresh(); }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="Remotes" subtitle={checkoutStore.status?.repo} bind:open busy={busy || loading} {error}>
  {#if settings}
    <label>Remote<select bind:value={remote} onchange={syncRemote}><option value="">Add a remote…</option>{#each settings.remotes as item}<option value={item.name}>{item.name}</option>{/each}</select></label>
    <label>Remote name<input bind:value={remoteName} disabled={Boolean(remote)} /></label>
    <label>URL to change<select bind:value={kind} onchange={syncAddress} disabled={!remote}><option value="fetch">Fetch URL</option><option value="push">Push URL</option>{#if !remote}<option value="new">New remote</option>{/if}</select></label>
    <label>Git URL or local path<input bind:value={address} /></label>
    <div class="inline"><Button onclick={fetchRemote} disabled={busy || !remote}>Fetch branches</Button><Button onclick={saveRemote} variant="primary" disabled={busy || !remoteName || !address}>Save remote</Button></div>
    <h3>Branch upstream</h3><label>Local branch<select bind:value={local}><option value="">Choose a local branch</option>{#each settings.localBranches as branch}<option value={branch.ref}>{branch.name}{branch.missingUpstream ? ' (upstream missing)' : ''}</option>{/each}</select></label>
    <label>Remote-tracking branch<select bind:value={upstream}><option value="">Choose a fetched branch</option>{#each settings.remoteBranches as ref}<option value={ref}>{ref.replace('refs/remotes/', '')}</option>{/each}</select></label>
    <Button onclick={setUpstream} disabled={busy || !local || !upstream}>Set upstream</Button>
  {/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Close</Button><Button onclick={load} disabled={busy || loading}>Review current settings</Button>{/snippet}
</Modal>
