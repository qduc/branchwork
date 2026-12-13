<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { GitBranch, RefreshCw } from '@lucide/svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { ApiError, BranchworkClient } from '../../api/client';
  import { chooseNativeDirectory, isNative } from '../../api/transport';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { toasts } from '../../stores/toast.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import type { WorktreeEntry } from '../../types/git';

  let { oncheckout }: { oncheckout: (id: string) => void } = $props();
  let rows = $state<WorktreeEntry[]>([]);
  let query = $state('');
  let filter = $state('');
  let path = $state('');
  let mode = $state('existing');
  let branch = $state('');
  let start = $state('HEAD');
  let newBranch = $state('');
  let busy = $state('');
  let loading = $state(true);
  let error = $state('');
  let resultMessage = $state('');
  let removal = $state<WorktreeEntry>();
  let list = $state<HTMLDivElement>();
  let pathField = $state<HTMLInputElement>();
  let live = false;
  let client: BranchworkClient;
  onMount(() => {
    live = true;
    client = new BranchworkClient(checkoutStore.id);
    void load();
    return () => { live = false; };
  });
  const blocked = $derived(!!busy || loading);
  const filtered = $derived(rows.filter(row =>
    (!filter || (filter === 'locked' ? row.locked : filter === 'missing' ? row.missing : !row.branch && !row.bare)) &&
    `${row.path} ${row.branch ?? ''} ${row.head ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  const branches = $derived(checkoutStore.action?.branches ?? []);
  const occupied = $derived(new Set(rows.map(row => row.branch)));
  const available = $derived(branches.filter(ref => ref.kind === 'local' && !occupied.has(ref.branch)));
  const existing = $derived(available.find(ref => ref.branch === branch));
  const revision = $derived(branches.find(ref => ref.ref === start || ref.name === start));
  const expected = $derived(mode === 'existing' ? existing?.oid : start === 'HEAD' ? checkoutStore.status?.head : revision?.oid);
  const reason = $derived(checkoutStore.action?.operation ? 'Finish the current Git operation first.'
    : mode !== 'existing' ? '' : !available.length ? 'No local branch is free. Create a branch or choose a detached revision.'
    : branch && occupied.has(branch) ? 'This branch is already checked out.'
    : branch && !existing ? 'Choose an available local branch.' : '');
  const canAdd = $derived(!blocked && workspaceStore.canAdd && !reason && !!path.trim() &&
    (mode === 'existing' ? !!existing : !!start.trim() && (mode !== 'new' || !!newBranch.trim())));

  function describe(cause: unknown) { return cause instanceof Error ? cause.message : String(cause); }
  function current() { return live && client.checkout === checkoutStore.id; }
  // Disabling the initiating button can leave focus on the document. Don't
  // take it back if the user moved to another control while Git was busy.
  async function recoverFocus(id: string, openPath?: string) {
    await tick();
    if (!current() || document.activeElement !== document.body) return;
    if (openPath) focusEntry(openPath, 'open');
    else document.getElementById(id)?.focus();
  }
  async function refreshList() {
    error = ''; resultMessage = '';
    await load(true);
    await recoverFocus('find-worktrees');
  }
  async function load(refresh = false) {
    loading = true;
    try {
      const [entries] = await Promise.all([client.worktrees(), refresh && checkoutStore.refresh()]);
      if (current()) rows = entries;
    } catch (cause) { error = describe(cause); }
    finally { loading = false; }
  }
  async function browse() {
    error = '';
    try {
      const selection = await chooseNativeDirectory('worktree-parent', checkoutStore.status?.root);
      if (!selection || !current()) return;
      const parent = selection.path.endsWith(selection.separator) ? selection.path : selection.path + selection.separator;
      path = parent + (path.split(selection.separator).at(-1) || 'branchwork-worktree');
      await tick();
      pathField?.focus();
      pathField?.setSelectionRange(parent.length, path.length);
    } catch (cause) { error = describe(cause); }
  }
  function snapshot(entry: WorktreeEntry) {
    return { currentRef: entry.branch ? 'refs/heads/' + entry.branch : '', head: entry.head ?? '' };
  }
  function focusEntry(target: string, button: 'open' | 'remove') {
    const row = Array.from(list?.querySelectorAll<HTMLElement>('[data-path]') ?? []).find(item => item.dataset.path === target);
    (row?.querySelector<HTMLButtonElement>('button.' + button) ?? document.getElementById('find-worktrees'))?.focus();
    row?.scrollIntoView?.({ block: 'nearest' });
  }
  function add() {
    if (!canAdd || !current()) return;
    return changeWorktree('add', path, {
      ref: mode === 'existing' ? existing?.ref : start, expected,
      detached: mode === 'detached' ? '1' : '0', newBranch: mode === 'new' ? newBranch : undefined,
    });
  }
  function remove() {
    if (!removal || blocked || !workspaceStore.canAdd || !current()) return;
    return changeWorktree('remove', removal.path, { confirm: removal.path, ...snapshot(removal) });
  }
  async function changeWorktree(op: 'add' | 'remove', target: string, params: Record<string, unknown>) {
    const source = checkoutStore.status?.root || rows.find(row => row.current)?.path || client.checkout;
    const adding = op === 'add';
    const reviewed = removal;
    const operation = adding ? 'Worktree creation' : 'Worktree removal';
    const retry = 'Refresh Worktrees before retrying.';
    busy = op; error = ''; resultMessage = '';
    let confirmed = '';
    let warning = '';
    let failure = '';
    let rejected = false;
    try {
      const result = await client.worktrees({ op, ...params }, target);
      if (typeof result?.path === 'string') confirmed = result.path;
      if (typeof result?.workspaceWarning === 'string') warning = result.workspaceWarning;
    } catch (cause) {
      rejected = cause instanceof ApiError && cause.status === 400;
      failure = rejected ? describe(cause) : retry + ' ' + describe(cause);
    }
    if (!confirmed && !failure) failure = retry;
    if (!adding && confirmed) await workspaceStore.load();
    if (current()) {
      removal = undefined;
      if (adding && confirmed) {
        path = ''; branch = ''; newBranch = ''; query = ''; filter = '';
      }
      if (!adding || confirmed) await load(true);
    }
    busy = '';
    if (!current()) {
      const detail = [confirmed || target, 'From ' + source, failure || warning].filter(Boolean).join(' · ');
      if (failure) toasts.notify(operation + (rejected ? ' failed' : ' not confirmed'), 'error', detail);
      else toasts.notify(adding ? 'Worktree added' : 'Worktree removed', warning ? 'warning' : 'success', detail);
      return;
    }
    if (failure && reviewed) {
      const same = !error && rejected && filtered.some(row => row.openable && row.path === target &&
        row.branch === reviewed.branch && row.head === reviewed.head);
      const identity = reviewed.branch ? reviewed.branch + ' at ' + target : target;
      const message = rejected ? 'Could not remove ' : 'Worktree removal was not confirmed for ';
      const refreshError = error ? '\nCould not refresh Worktrees. ' + error : '';
      error = message + identity + '\n' + failure + refreshError;
      await recoverFocus('refresh-worktrees', same ? target : undefined);
      return;
    }
    if (failure) error = rejected ? failure : operation + ' was not confirmed. ' + failure;
    else resultMessage = adding ? 'Worktree added at ' + confirmed : ('Worktree removed. ' + warning).trim();
    if (adding && confirmed) {
      await tick();
      if (current()) focusEntry(confirmed, 'open');
    } else await recoverFocus(adding ? 'new-worktree-path' : 'find-worktrees');
  }
  async function openEntry(entry: WorktreeEntry) {
    if (blocked || !current() || !entry.openable) return;
    busy = 'open'; error = ''; resultMessage = '';
    try {
      const saved = workspaceStore.repos.find(repo => repo.path === entry.path && !repo.error);
      const result = workspaceStore.canAdd
        ? await workspaceStore.action('add', entry.path, { worktreeOf: client.checkout, ...snapshot(entry) })
        : saved;
      if (current() && typeof result?.id === 'string') {
        workspaceStore.returnTo = result.id;
        oncheckout(result.id);
      }
    } catch (cause) { error = describe(cause); }
    finally {
      busy = '';
      if (error) await recoverFocus('refresh-worktrees');
    }
  }
  async function review(entry?: WorktreeEntry) {
    const previous = removal;
    removal = entry;
    error = ''; resultMessage = '';
    await tick();
    if (entry) document.getElementById('cancel-worktree')?.focus();
    else if (previous) focusEntry(previous.path, 'remove');
  }
  function navigate(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const buttons = Array.from(list?.querySelectorAll<HTMLButtonElement>('button.open:not(:disabled)') ?? []);
    const index = buttons.indexOf(event.currentTarget as HTMLButtonElement);
    if (event.key === 'Enter' && index < 0 && filtered.length === 1) { buttons[0]?.click(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const next = event.key === 'ArrowDown' ? buttons[index + 1] : index < 0 ? buttons.at(-1) : buttons[index - 1];
    if (next) { event.preventDefault(); next.focus(); }
  }
</script>

<svelte:window onkeydown={(event) => {
  if (removal && event.key === 'Escape' && !event.defaultPrevented && !busy && !document.querySelector('[role=dialog],.context-menu')) {
    event.preventDefault();
    void review();
  }
}} />

<Modal id="worktrees-panel" title="Worktrees" subtitle={checkoutStore.repositoryLabel} inline focusOnOpen busy={blocked} {error}>
  {#if removal}
    <h3>Remove this worktree?</h3>
    <div class="review">
      <strong>{removal.branch || 'Detached HEAD'} · {removal.head?.slice(0, 12)}</strong>
      <code>{removal.path}</code>
    </div>
    <p>Git will delete this checkout folder if it has no local changes, untracked or ignored files.
      {removal.branch ? 'The branch stays in the repository.' : 'Removal stops if the detached commit could be lost.'}
    </p>
  {:else}
    {#if resultMessage}<p class="result" role="status">{resultMessage}</p>{/if}
    <div class="filters">
      <SearchInput id="find-worktrees" bind:value={query} label="Find worktrees" onclear={() => query = ''} placeholder="Branch, path, or commit" onkeydown={navigate} />
      <Select label="Worktree status" bind:value={filter} options={[
        {value:'',label:'All worktrees'}, {value:'locked',label:'Locked'}, {value:'missing',label:'Missing'}, {value:'detached',label:'Detached'},
      ]} />
      <IconButton id="refresh-worktrees" label="Refresh worktrees" disabled={blocked} onclick={refreshList}>
        <RefreshCw size={14} class={loading ? 'spinning' : ''} />
      </IconButton>
    </div>
    <div class="worktrees" bind:this={list}>
      {#each filtered as entry (entry.path)}
        <section data-path={entry.path} class:current={entry.current}>
          <div class="identity">
            <div class="branch">
              <GitBranch size={14} /><strong>{entry.branch || (entry.bare ? 'Bare repository' : 'Detached HEAD')}</strong>
              {#if entry.head}<code title={entry.head}>{entry.head.slice(0, 8)}</code>{/if}
              {#if entry.current}<span class="badge accent">Current</span>{/if}
              {#if entry.main}<span>Main worktree</span>{/if}
              {#if entry.locked}<span class="attention">Locked</span>{/if}
              {#if entry.missing}<span class="attention">Missing</span>{/if}
            </div>
            <span class="path">{entry.path}</span>
          </div>
          <div class="actions">
            {#if entry.openable && (workspaceStore.canAdd || workspaceStore.repos.some(repo => repo.path === entry.path && !repo.error))}
              <button class="button sm open" title={'Open ' + entry.path} onclick={() => openEntry(entry)} onkeydown={navigate} disabled={blocked}>Open</button>
            {/if}
            {#if entry.removable && workspaceStore.canAdd}
              <button class="button sm ghost remove" title={'Review removal of ' + entry.path} onclick={() => review(entry)} disabled={blocked}>Remove…</button>
            {/if}
          </div>
        </section>
      {:else}
        <p class="empty-inline">{loading ? 'Loading…' : 'No matching worktrees.'}</p>
      {/each}
    </div>
    {#if workspaceStore.canAdd}
      <form id="add-worktree" onsubmit={(event) => { event.preventDefault(); void add(); }}>
        <h3>Add worktree</h3>
        <div class="fields">
          <label>Checkout mode<select bind:value={mode} disabled={blocked}>
            <option value="existing">Existing branch</option><option value="new">Create a branch</option><option value="detached">Detached revision</option>
          </select></label>
          {#if mode === 'existing'}
            <label>Find branch<input list="free-branches" bind:value={branch} placeholder="Available local branches" disabled={blocked || !available.length} /></label>
            <datalist id="free-branches">{#each available as ref}<option value={ref.branch}>{ref.oid.slice(0, 8)}</option>{/each}</datalist>
          {:else}
            <label>Starting branch or revision<input bind:value={start} disabled={blocked} /></label>
            {#if mode === 'new'}<label>New branch name<input bind:value={newBranch} disabled={blocked} /></label>{/if}
          {/if}
        </div>
        <div class="destination">
          <label>New worktree path<input id="new-worktree-path" bind:this={pathField} bind:value={path} disabled={blocked} placeholder="/absolute/path/to/new-worktree" /></label>
          {#if isNative()}<Button onclick={browse} disabled={blocked}>Choose parent folder…</Button>{/if}
        </div>
        {#if reason}<p class="hint">{reason}</p>
        {:else if expected}<p class="hint">Starting commit · <code>{expected.slice(0, 12)}</code></p>{/if}
      </form>
    {/if}
  {/if}
  {#snippet footer()}
    {#if removal}
      <Button id="cancel-worktree" onclick={() => review()} disabled={blocked}>Cancel</Button>
      <Button onclick={remove} variant="danger" disabled={blocked}>{busy === 'remove' ? 'Removing…' : 'Remove worktree'}</Button>
    {:else if workspaceStore.canAdd}
      <Button type="submit" form="add-worktree" variant="primary" disabled={!canAdd}>{busy === 'add' ? 'Adding…' : 'Add worktree'}</Button>
    {/if}
  {/snippet}
</Modal>

<style>
  .filters, .destination, .fields, .actions, .branch { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .filters :global(.search-input), .fields label, .destination label { flex: 1 1 170px; min-width: 0; }
  :global(#worktrees-panel > .modal-error) { flex-shrink: 0; }
  :global(#worktrees-panel > .modal-body) { grid-auto-rows: max-content; }
  @media (max-height: 640px) {
    :global(#worktrees-panel) { padding-block: 12px; }
    :global(#worktrees-panel > .modal-body) { gap: 10px; padding-block: 10px; }
  }
  .worktrees { overflow: auto; max-height: 40vh; }
  section { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 9px 6px; border-bottom: 1px solid var(--color-line); }
  section.current { background: var(--color-side); }
  section:focus-within { background: var(--color-selection); }
  .identity { flex: 1 1 205px; min-width: 0; overflow-wrap: anywhere; }
  .branch { gap: 5px 8px; font-size: 12px; }
  .branch strong { font-size: 13px; }
  .path, .branch code, .branch span:not(.badge,.attention) { color: var(--color-muted); }
  .path { display: block; margin-top: 3px; font-size: 12px; }
  .review, form { display: grid; gap: 10px; padding-top: 4px; }
  .review, .result { overflow-wrap: anywhere; }
  .destination, .fields { align-items: end; }
  input, select { width: 100%; min-width: 0; }
</style>
