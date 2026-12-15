<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Verdict from '../../components/ui/Verdict.svelte';
  import { BranchworkClient } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { router } from '../../stores/router.svelte';
  import { tracking } from '../../stores/tracking.svelte';
  import { toasts } from '../../stores/toast.svelte';
  import type { NetworkSettings } from '../../types/git';

  let { onstale }: { onstale: (remote: string) => void } = $props();
  let live = true;
  onDestroy(() => { live = false; });
  let client: BranchworkClient;
  let settings = $state<NetworkSettings | null>(null);
  let remote = $state('');
  let remoteName = $state('');
  let address = $state('');
  let editing = $state(false);
  let kind = $state<'new' | 'fetch' | 'push'>('new');
  let local = $state('');
  let upstream = $state('');
  let reviewedOid = $state('');
  let busy = $state(false);
  let loading = $state(false);
  let error = $state('');
  type Outcome = { message: string; tone: 'success' | 'warning' | 'error' };
  let result = $state<Outcome>();
  const selectedRemote = $derived(settings?.remotes.find(item => item.name === remote));
  const selectedBranch = $derived(settings?.localBranches.find(branch => branch.ref === local));
  const disabled = $derived(busy || loading);
  const sameAddress = $derived(selectedRemote?.fetch.length === 1 && selectedRemote.push.length === 1 && selectedRemote.fetch[0] === selectedRemote.push[0]);
  const changed = $derived(settings && (settings.head !== checkoutStore.status?.currentRef || reviewedOid !== checkoutStore.status?.head));
  const publishRef = $derived(`refs/remotes/${remote}/${selectedBranch?.name}`);
  const known = $derived(settings?.remoteBranches.includes(publishRef));

  onMount(() => {
    client = new BranchworkClient(checkoutStore.id);
    if (router.route.page === 'checkout' && router.route.checkoutId === client.checkout) {
      local = router.route.upstreamRef ?? '';
    }
    void load();
    function removed(event: Event) {
      if ((event as CustomEvent).detail === client.checkout && !editing && !disabled) void load();
    }
    window.addEventListener('branchwork:tracking-removed', removed);
    return () => window.removeEventListener('branchwork:tracking-removed', removed);
  });

  async function load(preferred = remote, refresh = false) {
    loading = true;
    error = '';
    result = undefined;
    try {
      if (refresh) await checkoutStore.refresh();
      if (!live || client.checkout !== checkoutStore.id) return;
      const reviewed = await client.networkSettings();
      if (!live || client.checkout !== checkoutStore.id) return;
      settings = reviewed;
      reviewedOid = checkoutStore.status?.currentRef === reviewed.head ? checkoutStore.status?.head ?? '' : '';
      const missing = !!local && !reviewed.localBranches.some(branch => branch.ref === local);
      local = missing ? '' : local || reviewed.head;
      const tracked = reviewed.localBranches.find(branch => branch.ref === local)?.upstream;
      remote = reviewed.remotes.find(item => item.name === preferred)?.name
        ?? reviewed.remotes.find(item => tracked?.startsWith(`refs/remotes/${item.name}/`))?.name
        ?? reviewed.remotes.find(item => item.name === 'origin')?.name ?? reviewed.remotes[0]?.name ?? '';
      selectRemote(remote);
      if (missing) error = 'The selected branch is no longer available. Choose a local branch.';
    } catch (cause) {
      settings = null;
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  function selectRemote(name: string) {
    remote = name;
    editing = false;
    kind = name ? 'fetch' : 'new';
    remoteName = name || (settings?.remotes.some(item => item.name === 'origin') ? '' : 'origin');
    address = '';
    selectBranch();
  }

  function selectBranch() {
    error = '';
    result = undefined;
    const tracked = selectedBranch?.upstream;
    upstream = tracked && settings?.remoteBranches.includes(tracked) ? tracked
      : !tracked && known ? publishRef : '';
  }

  async function focus(id: string) {
    await tick();
    if (live) document.getElementById(id)?.focus();
  }

  async function run(op: 'save-remote' | 'fetch-remote' | 'publish' | 'set-upstream',
    params: Record<string, string>, body = '', preferredRemote = remote) {
    if (!settings || disabled || client.checkout !== checkoutStore.id) return;
    const recordFetch = op === 'fetch-remote' && tracking.remoteFetch(client.checkout, settings.head, remote);
    const branch = selectedBranch?.name;
    const source = checkoutStore.status?.root || client.checkout;
    const target = op === 'publish' ? `${preferredRemote}/${branch}`
      : op === 'set-upstream' ? body.replace('refs/remotes/', '') : preferredRemote;
    const failure = {
      'save-remote': `Could not save ${target}.`,
      'fetch-remote': `Could not fetch branches from ${target}.`,
      'set-upstream': `Could not set ${target} as the upstream for ${branch}.`,
      publish: `Publishing ${target} was not confirmed.`
    }[op];
    let outcome: Outcome;
    busy = true;
    error = '';
    result = undefined;
    try {
      const request = client.network<{ ok: boolean; tracked?: boolean; existing?: boolean }>({ op, ticket: settings.ticket, ...params }, body);
      const response = op === 'fetch-remote' || op === 'publish'
        ? await checkoutStore.trackNetworkProgress(client.checkout, request) : await request;
      if (recordFetch && response.ok) recordFetch();
      if (op === 'publish' && response.existing) {
        outcome = { tone: 'warning', message: `${target} already exists. Fetch branches, then set the upstream.` };
      } else if (!response.ok) {
        outcome = { tone: 'error', message: op === 'publish' ? 'Review the remote branch before retrying.' : 'Review current settings before retrying.' };
      } else if (op === 'publish' && !response.tracked) {
        outcome = { tone: 'warning', message: `Published ${target}, but the upstream was not set. Fetch branches and review tracking.` };
      } else if (op === 'publish') outcome = { tone: 'success', message: `Published ${target} and set it as the upstream.` };
      else if (op === 'fetch-remote') outcome = { tone: 'success', message: `Fetched branches from ${target}.` };
      else if (op === 'save-remote') outcome = { tone: 'success', message: `Saved ${target}.` };
      else outcome = { tone: 'success', message: `${branch} now tracks ${target}.` };
    } catch (cause) {
      outcome = { tone: 'error', message: cause instanceof Error ? cause.message : String(cause) };
    }
    if (outcome.tone !== 'error' && client.checkout === checkoutStore.id) {
      await checkoutStore.refresh(true);
      if (live && client.checkout === checkoutStore.id) await load(preferredRemote);
    }
    busy = false;
    // A checkout switch destroys this panel, but the switcher itself can still be taking input over it.
    const panel = live && client.checkout === checkoutStore.id && document.getElementById('remote-settings');
    const active = panel && !panel.closest('[inert]') && (document.activeElement === document.body || panel.contains(document.activeElement));
    if (!active) {
      if (outcome.tone === 'error') toasts.notify(failure, 'error', `${source} — ${outcome.message}`);
      else toasts.notify(outcome.message, outcome.tone, source);
    }
    if (!panel) return;
    if (outcome.tone === 'error') error = `${failure} ${outcome.message}`;
    else result = outcome;
    if (active) await focus(error ? editing || !remote ? 'remote-address' : 'review-remote-settings' : 'remote-result');
  }
</script>

<Modal id="remote-settings" title="Remotes" subtitle={checkoutStore.repositoryLabel} inline focusOnOpen busy={disabled} {error}>
  {#if result}
    <div id="remote-result" tabindex="-1"><Verdict tone={result.tone === 'warning' ? 'warn' : 'ok'}>{result.message}</Verdict></div>
  {:else if loading && !settings}
    <Verdict tone="busy">Reading remote settings…</Verdict>
  {/if}
  {#if settings}
    <div class="remote-row">
      <label>Remote<select value={remote} disabled={disabled || editing} onchange={(event) => selectRemote(event.currentTarget.value)}>
        <option value="">Add a remote…</option>
        {#each settings.remotes as item (item.name)}<option value={item.name}>{item.name}</option>{/each}
      </select></label>
      {#if selectedRemote && !editing}
        <Button onclick={() => run('fetch-remote', { name: remote })} {disabled}>Fetch branches</Button>
        <Button id="edit-remote" onclick={() => { result = undefined; editing = true; void focus('remote-address'); }} {disabled}>Edit URL…</Button>
      {/if}
    </div>
    {#if selectedRemote}
      <dl>
        <dt>{sameAddress ? 'Fetch and push' : 'Fetch'}</dt><dd>{selectedRemote.fetch.join('\n') || 'Unavailable'}</dd>
        {#if !sameAddress}<dt>Push</dt><dd>{selectedRemote.push.join('\n') || 'Unavailable'}</dd>{/if}
      </dl>
      {#if selectedRemote.push.length > 1}
        <Verdict tone="warn">Push needs one destination. {remote} has {selectedRemote.push.length} push URLs.</Verdict>
      {/if}
    {/if}
    {#if !selectedRemote || editing}
      <div class="remote-fields">
        {#if remote}
          <label>URL to change<select bind:value={kind} onchange={() => address = ''} {disabled}>
            <option value="fetch">Fetch URL</option><option value="push">Push URL</option>
          </select></label>
        {:else}
          <label>Remote name<input bind:value={remoteName} {disabled} placeholder="origin" /></label>
        {/if}
        <label>Git URL or local path<input id="remote-address" bind:value={address} {disabled} /></label>
      </div>
      <div class="inline">
        <Button onclick={() => run('save-remote', { name: remoteName.trim(), kind }, address, remoteName.trim())}
          variant="primary" disabled={disabled || !remoteName.trim() || !address.trim()}>Save remote</Button>
        {#if selectedRemote}<Button onclick={() => { selectRemote(remote); void focus('edit-remote'); }} {disabled}>Cancel</Button>{/if}
      </div>
    {:else}
      <h3>Branch upstream</h3>
      {#if changed}
        <Verdict tone="warn">The checkout changed. Review current settings before continuing.</Verdict>
      {:else}
        <div class="remote-fields branches">
          <label>Local branch<select value={local} onchange={(event) => { local = event.currentTarget.value; selectBranch(); }} {disabled}>
            <option value="">Choose a local branch</option>
            {#each settings.localBranches as branch (branch.ref)}
              <option value={branch.ref}>{branch.name}{branch.missingUpstream ? ' (upstream missing)' : ''}</option>
            {/each}
          </select></label>
          <label>Remote-tracking branch<select bind:value={upstream} disabled={disabled || !settings.remoteBranches.length}>
            <option value="">{settings.remoteBranches.length ? 'Choose a fetched branch' : 'No branches fetched'}</option>
            {#each settings.remoteBranches as ref (ref)}<option value={ref}>{ref.replace('refs/remotes/', '')}</option>{/each}
          </select></label>
        </div>
        {#if selectedBranch}
          {#if selectedBranch.upstream}
            <p class="hint"><code>{selectedBranch.name}</code> tracks <code>{selectedBranch.upstream.replace('refs/remotes/', '')}</code>{selectedBranch.missingUpstream ? ' (missing)' : ''}.</p>
          {:else if known}
            <p class="hint"><code>{remote}/{selectedBranch.name}</code> already exists locally as a remote-tracking branch.</p>
          {/if}
          {#if upstream && upstream !== selectedBranch.upstream}
            <div class="inline">
              <Button variant="primary" onclick={() => run('set-upstream', { ref: local }, upstream)} {disabled}>Set upstream</Button>
              <span class="hint">{selectedBranch.name} → {upstream.replace('refs/remotes/', '')}</span>
            </div>
          {:else if !selectedBranch.upstream && local === settings.head && reviewedOid && !known && result?.tone !== 'warning'}
            {#if selectedRemote.push.length === 1}
              <div class="publish">
                <p>Create <strong>{remote}/{selectedBranch.name}</strong> at <code>{reviewedOid.slice(0, 10)}</code> and track the new branch.</p>
                <Button variant="primary" onclick={() => run('publish', { ref: local, oid: reviewedOid, name: remote })} {disabled}>Publish branch</Button>
              </div>
            {:else if !selectedRemote.push.length}
              <Verdict tone="warn">Publishing requires one push URL for {remote}.</Verdict>
            {/if}
          {:else if !upstream}
            <p class="hint">Fetch branches to choose an upstream for {selectedBranch.name}.</p>
          {/if}
        {/if}
      {/if}
    {/if}
  {/if}
  {#snippet footer()}
    <Button id="review-remote-settings" variant="ghost" onclick={() => load(remote, true)} disabled={disabled || editing}>Review current settings</Button>
    {#if selectedRemote && !editing}
      <Button variant="ghost" onclick={() => onstale(remote)} {disabled}>Review stale tracking branches…</Button>
    {/if}
  {/snippet}
</Modal>

<style>
  .remote-row, .publish { display: flex; align-items: end; flex-wrap: wrap; gap: 8px; }
  .remote-row label, .publish p { flex: 1 1 180px; min-width: 0; }
  .remote-fields { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(0, 2fr); gap: 12px; }
  .branches { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .remote-fields label, select, input { min-width: 0; width: 100%; }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 16px; margin: 0; }
  dt { color: var(--color-muted); }
  dd { margin: 0; white-space: pre-wrap; font: 12px/1.5 var(--font-mono); }
  dd, p, .hint { overflow-wrap: anywhere; }
  h3 { border-top: 1px solid var(--color-line); padding-top: 16px; }
  .publish { align-items: center; gap: 14px; }
  @media (max-width: 660px) { .remote-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
