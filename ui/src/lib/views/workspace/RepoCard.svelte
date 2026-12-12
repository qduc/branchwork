<script lang="ts">
  import { copyText } from '../../clipboard';
  import { ArrowDown, ArrowUp, Check, CircleAlert, FolderGit2, GitBranch, Trash2 } from '@lucide/svelte';
  import type { WorkspaceEntry } from '../../types/git';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';

  let { repo, canForget, onclick, onopenchanges, onforget, onkeydown }: {
    repo: WorkspaceEntry;
    canForget: boolean;
    onclick: () => void;
    onopenchanges: () => void;
    onforget: () => void;
    onkeydown: (event: KeyboardEvent) => void;
  } = $props();
  const attention = $derived(workspaceStore.needsAttention(repo));
  const items: MenuItem[] = $derived([
    { label: 'Open repository', action: onclick, disabled: !!repo.error, reason: repo.error ?? undefined },
    { label: 'Open Local Changes', action: onopenchanges, disabled: !!repo.error, reason: repo.error ?? undefined },
    { label: 'Copy repository path', action: () => copyText(repo.path, 'Repository path') },
    ...(canForget ? [{ label: 'Forget from recent repositories', action: onforget, danger: true }] : []),
  ]);
</script>

<li class="repository-row">
  <ActionContextMenu {items} label={`Actions for ${repo.name}`}>
  <button class="repository-open" data-repository-open type="button" aria-disabled={Boolean(repo.error)} aria-haspopup="menu"
    onclick={() => { if (!repo.error) onclick(); }} {onkeydown}>
    <span class="repository-identity">
      <FolderGit2 size={16} strokeWidth={1.6} />
      <span class="repository-details">
        <strong title={repo.name}>{repo.name}</strong>
        <span class="repository-path" title={repo.path}>{repo.path}</span>
      </span>
    </span>
    <span class="repository-branch" title={repo.branch ?? undefined}>
      {#if repo.branch}<GitBranch size={13} strokeWidth={1.6} /><span>{repo.branch}</span>{/if}
    </span>
    <span class="repository-status">
      {#if repo.error || repo.summaryError}
        <span class="danger" title={repo.error || repo.summaryError}><CircleAlert size={13} />{repo.error || repo.summaryError}</span>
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
    </span>
  </button>
  {#if canForget}
    <div class="repository-actions">
      <IconButton label={`Forget ${repo.name}`} size="sm" onclick={onforget}><Trash2 size={14} strokeWidth={1.7} /></IconButton>
    </div>
  {/if}
  </ActionContextMenu>
</li>

<style>
  .repository-row { display: flex; border-bottom: 1px solid var(--color-line); }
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
  .repository-details strong, .repository-path, .repository-branch span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .repository-path, .repository-status { color: var(--color-muted); font-size: 11px; }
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
  .repository-actions { display: grid; width: 36px; flex: 0 0 36px; place-items: center; }

  @media (max-width: 560px) {
    .repository-open { gap: 3px 12px; }
    .repository-status { grid-column: 1 / -1; padding-left: 23px; }
    .repository-status:empty { display: none; }
  }
</style>
