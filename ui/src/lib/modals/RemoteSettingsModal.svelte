<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import type { NetworkSettings } from '../types/git';

  let { open = $bindable(false), onstale }: { open?: boolean; onstale: (remote: string) => void } = $props();
  let client: BranchworkClient;
  let settings = $state<NetworkSettings | null>(null);
  let remote = $state('');
  let remoteName = $state('');
  let address = $state('');
  let kind = $state<'new' | 'fetch' | 'push'>('new');
  let local = $state('');
  let upstream = $state('');
  let reviewedOid = $state('');
  let busy = $state(false);
  let loading = $state(false);
  let error = $state('');
  let resultMessage = $state('');
  const selectedRemote = $derived(settings?.remotes.find(item => item.name === remote));
  const configuredAddress = $derived(kind === 'push' ? selectedRemote?.push[0] : selectedRemote?.fetch[0]);
  const selectedBranch = $derived(settings?.localBranches.find(branch => branch.ref === local));
  const canPublish = $derived(Boolean(selectedRemote && selectedBranch && !selectedBranch.upstream && local === settings?.head && reviewedOid));

  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    void load();
  });

  async function load(preferredRemote = remote) {
    loading = true;
    error = '';
    try {
      const reviewed = await client.networkSettings();
      settings = reviewed;
      reviewedOid = checkoutStore.status?.currentRef === reviewed.head ? checkoutStore.status?.head ?? '' : '';
      local = reviewed.localBranches.some(branch => branch.ref === local) ? local : reviewed.head;
      remote = reviewed.remotes.find(item => item.name === preferredRemote)?.name ?? reviewed.remotes[0]?.name ?? '';
      selectBranch();
      selectRemote();
    } catch (cause) {
      settings = null;
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  function selectRemote() {
    kind = remote ? 'fetch' : 'new';
    remoteName = remote || 'origin';
    address = '';
  }

  function selectBranch() {
    const tracked = settings?.localBranches.find(branch => branch.ref === local)?.upstream;
    upstream = tracked && settings?.remoteBranches.includes(tracked) ? tracked : '';
  }

  async function run(op: string, params: Record<string, string>, body = '', preferredRemote = remote) {
    if (!settings || loading || busy || client.checkout !== checkoutStore.id) return;
    busy = true;
    error = '';
    resultMessage = '';
    try {
      const request = client.network({ op, ticket: settings.ticket, ...params }, body);
      if (op === 'fetch-remote' || op === 'publish') await checkoutStore.trackNetworkProgress(client.checkout, request);
      else await request;
      await checkoutStore.refreshAfterOperation(client.checkout);
      if (!open || client.checkout !== checkoutStore.id) return;
      await load(preferredRemote);
      if (op === 'publish') resultMessage = 'Branch published.';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>

<Modal title="Remotes" subtitle={checkoutStore.status?.repo} bind:open busy={busy || loading} {error}>
  {#if resultMessage}<p role="status">{resultMessage}</p>{/if}
  {#if settings}
    <label>Remote<select value={remote} onchange={(event) => { remote = event.currentTarget.value; selectRemote(); }} disabled={busy || loading}>
      <option value="">Add a remote…</option>
      {#each settings.remotes as item (item.name)}<option value={item.name}>{item.name}</option>{/each}
    </select></label>
    <label>Remote name<input bind:value={remoteName} disabled={busy || loading || Boolean(remote)} /></label>
    {#if remote}
      <label>URL to change<select bind:value={kind} onchange={() => address = ''} disabled={busy || loading}>
        <option value="fetch">Fetch URL</option><option value="push">Push URL</option>
      </select></label>
    {/if}
    <label>Git URL or local path<input bind:value={address} placeholder={configuredAddress ?? ''} disabled={busy || loading} /></label>
    <div class="inline">
      <Button onclick={() => run('save-remote', { name: remoteName.trim(), kind }, address, remoteName.trim())}
        variant="primary" disabled={busy || loading || !remoteName.trim() || !address}>Save remote</Button>
      {#if remote}
        <Button onclick={() => run('fetch-remote', { name: remote })} disabled={busy || loading}>Fetch branches</Button>
        <Button onclick={() => onstale(remote)} disabled={busy || loading}>Review stale tracking branches…</Button>
      {/if}
    </div>
    <h3>Branch upstream</h3>
    <label>Local branch<select value={local} onchange={(event) => { local = event.currentTarget.value; selectBranch(); }} disabled={busy || loading}>
      <option value="">Choose a local branch</option>
      {#each settings.localBranches as branch (branch.ref)}
        <option value={branch.ref}>{branch.name}{branch.missingUpstream ? ' (upstream missing)' : ''}</option>
      {/each}
    </select></label>
    <label>Remote-tracking branch<select bind:value={upstream} disabled={busy || loading}>
      <option value="">Choose a fetched branch</option>
      {#each settings.remoteBranches as ref (ref)}<option value={ref}>{ref.replace('refs/remotes/', '')}</option>{/each}
    </select></label>
    <Button onclick={() => run('set-upstream', { ref: local }, upstream)} disabled={busy || loading || !local || !upstream}>Set upstream</Button>
    {#if canPublish && selectedBranch}
      <p>Publish <code>{selectedBranch.name}</code> at <code>{reviewedOid.slice(0, 10)}</code> to <code>{remote}</code> and set its upstream.</p>
      <Button onclick={() => run('publish', { ref: local, oid: reviewedOid, name: remote })} disabled={busy || loading}>Publish branch</Button>
    {/if}
  {/if}
  {#snippet footer()}
    <Button onclick={() => open = false} disabled={busy}>Close</Button>
    <Button onclick={() => load()} disabled={busy || loading}>Review current settings</Button>
  {/snippet}
</Modal>
