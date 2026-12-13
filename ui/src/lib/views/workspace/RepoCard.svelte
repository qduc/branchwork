<script lang="ts">
  import { repositoryLocationActions } from '../../git/repositoryActions';
  import { ArrowDown, ArrowUp, Check, CircleAlert, FolderGit2, GitBranch, X } from '@lucide/svelte';
  import RepositoryPath from './RepositoryPath.svelte';
  import { tick } from 'svelte';
  import Button from '../../components/ui/Button.svelte';
  import type { WorkspaceEntry } from '../../types/git';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';

  let { repo, shared, canForget, onclick, onopenchanges, onforget, onkeydown }: {
    repo: WorkspaceEntry;
    shared?: string;
    canForget: boolean;
    onclick: () => void;
    onopenchanges: () => void;
    onforget: () => Promise<void>;
    onkeydown: (event: KeyboardEvent) => void;
  } = $props();
  const target = $derived(shared === undefined ? repo.name : repo.path);
  const attention = $derived(workspaceStore.needsAttention(repo));
  const checking = $derived(workspaceStore.pending[repo.id]);
  let confirming = $state(false);
  let busy = $state(false);
  let row = $state<HTMLButtonElement>();
  let review = $state<HTMLDivElement>();
  async function confirmForget() {
    confirming = true;
    await tick();
    review?.querySelector('button')?.focus();
  }
  async function dismiss() {
    confirming = false;
    await tick();
    row?.focus();
  }
  async function forget() {
    if (busy) return;
    busy = true;
    await onforget();
    busy = false;
    if (row?.isConnected) await dismiss();
  }
  const items: MenuItem[] = $derived([
    { label: 'Open repository', action: onclick, disabled: !!repo.error, reason: repo.error ?? undefined },
    { label: 'Open Local Changes', action: onopenchanges, disabled: !!repo.error, reason: repo.error ?? undefined },
    ...repositoryLocationActions(repo.id, repo.path, !!repo.error),
    ...(canForget ? [{ label: 'Forget from recent repositories', action: confirmForget, danger: true }] : []),
  ]);
</script>

<li class="repository-row">
  <ActionContextMenu {items} label={`Actions for ${target}`}>
  <button class="repository-open" bind:this={row} data-repository-open={repo.id} type="button" aria-disabled={Boolean(repo.error)} aria-keyshortcuts="Shift+F10"
    onclick={() => { if (!repo.error) onclick(); }} {onkeydown}>
    <span class="repository-identity">
      <FolderGit2 size={16} strokeWidth={1.6} />
      <span class="repository-details">
        <strong title={repo.name}>{repo.name}</strong>
        <RepositoryPath path={repo.path} {shared} />
      </span>
    </span>
    <span class="repository-branch" title={repo.branch ?? undefined}>
      {#if repo.branch}<GitBranch size={13} strokeWidth={1.6} /><span>{repo.branch}</span>
      {:else if repo.checkedAt && !repo.error}<span>Detached HEAD</span>{/if}
    </span>
    <span class="repository-status" class:failed={repo.error || repo.summaryError}>
      {#if repo.error || repo.summaryError}
        <span class="danger" title={repo.error || repo.summaryError}><CircleAlert size={13} />{repo.error ? 'Unavailable' : 'Status unavailable'}</span>
        <span class="sr-only">{repo.error || repo.summaryError}</span>
      {:else}
        {#if repo.operation}<span class="attention"><CircleAlert size={13} />{repo.operation}</span>{/if}
        {#if repo.changed}<span class="attention">{repo.changed} changed</span>{/if}
        {#if repo.ahead}<span class="ahead"><ArrowUp size={12} />{repo.ahead} ahead</span>{/if}
        {#if repo.behind}<span class="attention"><ArrowDown size={12} />{repo.behind} behind</span>{/if}
        {#if !attention && repo.checkedAt}<span class="clean"><Check size={13} />Clean</span>{/if}
        {#if repo.tracking === 'unavailable'}<span class="attention">Upstream unavailable</span>
        {:else if repo.tracking === 'no-remote'}<span>No remote configured</span>
        {:else if repo.tracking === 'unconfigured'}<span>No upstream set</span>{/if}
      {/if}
      {#if checking}<span>{repo.checkedAt ? 'Refreshing…' : 'Checking…'}</span>{/if}
    </span>
  </button>
  {#if repo.error || repo.summaryError}
    <button class="button sm retry" aria-label={shared === undefined ? undefined : `Retry ${target}`} disabled={checking} title={repo.error || repo.summaryError}
      onclick={() => { row?.focus(); workspaceStore.retry(repo.id); }}>Retry</button>
  {/if}
  {#if canForget}
    <div class="repository-actions">
      <IconButton label={`Forget ${target}`} size="sm" onclick={confirmForget}><X size={14} /></IconButton>
    </div>
  {/if}
  </ActionContextMenu>
  {#if confirming}
    <div class="forget-review" bind:this={review} role="presentation"
      onkeydown={(event) => { if (event.key === 'Escape' && !busy) void dismiss(); }}>
      <span>Forget <strong>{repo.path}</strong>? Files stay on disk.</span>
      <Button size="sm" disabled={busy} onclick={dismiss}>Cancel</Button>
      <Button size="sm" variant="danger" disabled={busy} onclick={forget}>Forget</Button>
    </div>
  {/if}
</li>

<style>
  .repository-row { display: flex; flex-wrap: wrap; align-items: center; border-bottom: 1px solid var(--color-line); }
  .forget-review {
    flex-basis: 100%;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 12px;
    font-size: 12px;
    background: var(--color-side);
  }
  .forget-review span { flex: 1 1 180px; overflow-wrap: anywhere; }
  .repository-row:hover { background: var(--color-raised); }
  .repository-open {
    display: grid;
    grid-template-columns: var(--repository-columns);
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: var(--repository-row-height, 46px);
    flex: 1;
    padding: 4px 12px;
    text-align: left;
  }
  .repository-open:focus-visible {
    background: var(--color-selection);
    outline-offset: -2px;
  }
  .repository-open[aria-disabled='true'] { cursor: default; }
  .repository-open[aria-disabled='true'] .repository-identity { color: var(--color-muted); }
  .repository-identity, .repository-branch { display: flex; gap: 7px; align-items: center; min-width: 0; }
  .repository-identity > :global(svg), .repository-branch { color: var(--color-accent); }
  .repository-details { display: grid; min-width: 0; line-height: 1.35; }
  .repository-details strong { font-weight: 600; }
  .repository-details strong, .repository-branch span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .repository-status { color: var(--color-muted); font-size: 11px; }
  .repository-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 8px;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .repository-status span { display: inline-flex; align-items: center; gap: 3px; }
  .repository-status .clean { color: var(--color-green); }
  .repository-status .ahead { color: var(--color-accent); }
  .repository-status .danger { color: var(--color-red); }
  .repository-status.failed { padding-right: 52px; }
  .retry { margin-left: -58px; width: 48px; margin-right: 10px; }
  .repository-actions { display: grid; width: 36px; flex: 0 0 36px; place-items: center; }

  @media (max-width: 600px), (min-width: 791px) and (max-width: 881px) {
    .repository-open { gap: 3px 12px; }
    .repository-status { grid-column: 1 / -1; padding-left: 23px; }
    .repository-status:empty { display: none; }
  }
</style>
