<script lang="ts">
  import { copyText } from '../../clipboard';
  import { tick } from 'svelte';
  import { ChevronDown, ChevronRight, FileCode2, FolderOpen, List, ListChecks, ListTree, Minus, Plus, SquareArrowOutUpRight, Trash2 } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { buildFileTree, type FileTreeNode } from '../../git/file-tree';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import type { ChangedFile } from '../../types/git';
  import { toasts } from '../../stores/toast.svelte';
  import { patchExportItems } from '../../git/patchExport';

  type Area = 'staged' | 'unstaged';
  type Group = Area | 'conflicts' | 'untracked';
  const groupOrder: Group[] = ['conflicts', 'unstaged', 'staged', 'untracked'];
  const groupTitle = { conflicts: 'Conflicts', unstaged: 'Unstaged', staged: 'Staged', untracked: 'Untracked' };
  type AfterStaging = 'follow' | 'next' | 'keep';
  const stagingPreferenceKey = 'branchwork.after-staging';
  function savedAfterStaging(): AfterStaging {
    const value = localStorage.getItem(stagingPreferenceKey);
    return value === 'next' || value === 'keep' ? value : 'follow';
  }

  let { onaction, ondelete, ondiscard, onexpand, onselect, onkeeppreview, visibleFiles,
    query = $bindable(''), reviewArea = $bindable(null), pending = $bindable(false) }: {
    onaction: (action: string) => void;
    ondelete: (paths: string[]) => void;
    ondiscard: (paths: string[]) => void;
    onexpand: () => void;
    onselect: () => void;
    onkeeppreview: (preview: { patch: string; file: string; staged: boolean } | undefined) => void;
    visibleFiles: ChangedFile[];
    query?: string;
    reviewArea?: 'staged' | 'partial' | null;
    pending?: boolean;
  } = $props();

  let tree = $state(false);
  let choosing = $state(false);
  let selected = $state<Partial<Record<Group, string[]>>>({});
  let collapsed = $state<Partial<Record<Group, boolean>>>({});
  let afterStaging = $state(savedAfterStaging());
  let dragged = $state<{ file: ChangedFile; group: Group }>();
  let dragTarget = $state<Group>();
  let selectionVersion = 0;
  let fileList: HTMLDivElement;
  const all = $derived(checkoutStore.changedFiles);
  const operation = $derived(!!checkoutStore.action?.operation);
  const locked = $derived(pending || checkoutStore.busy);
  const filter = $derived(query.trim().toLowerCase());
  const groups = $derived({
    conflicts: all.filter(file => file.conflicts),
    unstaged: all.filter(file => !file.conflicts && !file.staged && !file.untracked),
    staged: all.filter(file => file.staged),
    untracked: all.filter(file => file.untracked)
  });
  const unstagedPaths = $derived(new Set([...groups.unstaged, ...groups.untracked].map(file => file.path)));
  const stagedPaths = $derived(new Set(groups.staged.map(file => file.path)));
  const rowIds = $props.id();
  const visibleSet = $derived(new Set(visibleFiles));
  const undoPaths = $derived(checkoutStore.undoStagingPaths);
  const showUndo = $derived(!collapsed.staged && undoPaths?.every(path =>
    visibleFiles.some(file => file.staged && file.path === path)));
  const discardable = $derived(visibleFiles.filter(file => !file.conflicts && !file.staged && !file.untracked));
  const visibleGroups = $derived.by(() => {
    const order = reviewArea && !operation ? ['staged'] as const : groupOrder;
    return order.map(group => ({
      group,
      matches: groups[group].filter(file => visibleSet.has(file))
    })).filter(({ group, matches }) => matches.length > 0 || canDrop(group));
  });

  $effect(() => {
    checkoutStore.id;
    choosing = false;
    selected = {};
    collapsed = {};
    dragged = undefined;
    dragTarget = undefined;
  });

  function toggleSelection(group: Group, path: string, checked: boolean) {
    const paths = selected[group] ?? [];
    selected[group] = checked ? [...paths, path] : paths.filter(item => item !== path);
  }

  function selectFile(file: ChangedFile, area: Area) {
    selectionVersion++;
    onselect();
    if (file.conflicts) onaction(`conflict:${file.path}`);
    else if (checkoutStore.selectedFile !== file.path || checkoutStore.selectedArea !== area || !checkoutStore.activePatchToken) {
      void checkoutStore.selectFile(file.path, area);
    }
  }

  function openDiff(file: ChangedFile, area: Area) {
    selectFile(file, area);
    if (!file.conflicts) onexpand();
  }

  function visibleRows() {
    return Array.from(fileList.querySelectorAll<HTMLButtonElement>('.changed-file')).filter(row => {
      if (row.closest('[hidden]')) return false;
      for (let folder = row.closest('details'); folder; folder = folder.parentElement?.closest('details') ?? null) {
        if (!folder.open) return false;
      }
      return true;
    });
  }

  function navigateRows(event: KeyboardEvent, current?: HTMLButtonElement) {
    const { key } = event;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (current ? !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key) : key !== 'ArrowDown') return;
    const rows = visibleRows();
    if (!rows.length) return;
    event.preventDefault();
    const index = current ? rows.indexOf(current) : -1;
    const next = key === 'Home' ? 0 : key === 'End' ? rows.length - 1 : index + (key === 'ArrowDown' ? 1 : -1);
    const row = rows[next];
    if (!row) return;
    row.focus();
    if (!row.classList.contains('selected') && row.dataset.conflict !== 'true') row.click();
  }

  function discardShown() {
    const shown = new Set(visibleRows().filter(row => row.dataset.group === 'unstaged').map(row => row.dataset.path));
    const paths = discardable.filter(file => shown.has(file.path)).map(file => file.path);
    if (paths.length && !operation && !locked) ondiscard(paths);
  }

  function canDrop(group: Group) {
    return !!dragged && !locked && !operation &&
      (dragged.group === 'staged' ? group === 'unstaged' && !reviewArea : group === 'staged');
  }

  function startDrag(event: DragEvent, file: ChangedFile, group: Group) {
    if (locked || operation || file.conflicts || !event.dataTransfer) return;
    dragged = { file, group };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', file.path);
  }

  function endDrag() {
    dragged = undefined;
    dragTarget = undefined;
  }

  function dragOver(event: DragEvent, group: Group) {
    if (!canDrop(group)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    dragTarget = group;
  }

  function dropFile(event: DragEvent, group: Group) {
    const source = dragged;
    if (!source || !canDrop(group)) return;
    event.preventDefault();
    endDrag();
    const file = groups[source.group].find(item => item.path === source.file.path && visibleSet.has(item));
    if (file) void changeStaging(source.group, [file.path], file);
  }

  async function changeStaging(group: Group, paths: string[], file?: ChangedFile) {
    if (locked || operation || !paths.length || paths.length > 200) return;
    const checkout = checkoutStore.id;
    const opener = document.activeElement;
    const restoreFocus = opener instanceof HTMLElement && fileList.contains(opener);
    const rowPath = opener?.closest('.changed-file-row')?.querySelector<HTMLButtonElement>('.changed-file')?.dataset.path;
    const preferredPath = rowPath ?? (paths.includes(checkoutStore.selectedFile) ? checkoutStore.selectedFile : paths[0]);
    const version = selectionVersion;
    const mode = afterStaging;
    const preview = {
      patch: checkoutStore.activePatch,
      file: checkoutStore.selectedFile,
      staged: checkoutStore.selectedArea === 'staged',
    };
    const keep = mode === 'keep' && paths.includes(preview.file) && checkoutStore.activePatchToken &&
      visibleFiles.some(file => file.path === preview.file && file.staged === preview.staged);
    const rowsBefore = mode === 'next' ? visibleRows() : [];
    const start = rowsBefore.findIndex(row => row.dataset.path === preferredPath && row.dataset.group === group);
    const nextPaths = [...rowsBefore.slice(start + 1), ...rowsBefore.slice(0, start + 1)]
      .filter(row => row.dataset.group === 'unstaged' || row.dataset.group === 'untracked')
      .map(row => row.dataset.path);
    pending = true;
    try {
      if (file) {
        if (file.staged) await checkoutStore.unstage(file.path);
        else await checkoutStore.stage(file.path);
      } else {
        await checkoutStore.stageBatch(paths, group === 'staged');
      }
      if (checkoutStore.id === checkout) {
        selected[group] = selected[group]?.filter(path => !paths.includes(path)) ?? [];
        if (selectionVersion === version) {
          if (mode === 'next' && group !== 'staged' && !reviewArea) {
            const next = nextPaths.find(path => path && visibleFiles.some(file => file.path === path && !file.staged && !file.conflicts));
            if (next) {
              onkeeppreview(undefined);
              await checkoutStore.selectFile(next, 'unstaged');
            }
          } else if (keep) {
            onkeeppreview(preview);
          }
        }
      }
    } catch (cause) {
      toasts.notifyError(cause);
    } finally {
      pending = false;
    }

    await tick();
    if (!restoreFocus || checkoutStore.id !== checkout || !fileList?.isConnected ||
      (document.activeElement !== opener && document.activeElement !== document.body)) return;
    if (!rowPath && opener.isConnected && !opener.matches(':disabled')) {
      opener.focus();
      return;
    }
    const rows = visibleRows();
    const pathRows = rows.filter(row => row.dataset.path === preferredPath);
    const current = rows.find(row => row.classList.contains('selected'));
    const next = (mode === 'next' ? current : undefined) ?? pathRows.find(row => row.classList.contains('selected'))
      ?? pathRows[0] ?? current ?? rows[0];
    (next ?? document.getElementById('changedFileSearch'))?.focus();
  }

  async function undoStaging() {
    if (locked || operation || !checkoutStore.canUndoStaging) return;
    const checkout = checkoutStore.id;
    const opener = document.activeElement;
    pending = true;
    try {
      await checkoutStore.undoStaging();
      if (checkoutStore.id === checkout) onkeeppreview(undefined);
    } catch (cause) {
      toasts.notifyError(cause);
    } finally {
      pending = false;
    }
    await tick();
    if (checkoutStore.id === checkout && document.activeElement === document.body && opener !== document.body) {
      (visibleRows().find(row => row.classList.contains('selected')) ?? document.getElementById('changedFileSearch'))?.focus();
    }
  }

  function menuFor(file: ChangedFile, group: Group, paths: string[]): MenuItem[] {
    const area = group === 'staged' ? 'staged' : 'unstaged';
    const selectedFiles = paths.length > 1;
    const scope = selectedFiles ? `${paths.length} selected files` : 'file';
    const busyReason = locked ? 'Wait for the current action to finish.' : undefined;
    const writeReason = operation ? 'Finish the current Git operation first.' : busyReason;
    const stageReason = writeReason ?? (paths.length > 200 ? 'Select up to 200 files.' : undefined);
    const items: MenuItem[] = [{
      label: file.conflicts ? 'Resolve conflict…' : selectedFiles ? 'Show diff for this file' : 'Show diff',
      action: () => selectFile(file, area),
    }, {
      label: selectedFiles ? 'Copy selected file paths' : 'Copy file path',
      action: () => copyText(paths.join('\n'), paths.length > 1 ? 'Paths' : 'Path'),
    }];
    if (file.conflicts) return items;
    items.push({
      label: 'Expand diff',
      action: () => openDiff(file, area),
    }, ...patchExportItems(checkoutStore.id, checkoutStore.changedFiles, paths, busyReason), { divider: true, label: '' }, {
      label: `${area === 'staged' ? 'Unstage' : 'Stage'} ${scope}`,
      disabled: !!stageReason, reason: stageReason,
      action: () => void changeStaging(group, paths, selectedFiles ? undefined : file),
    });
    if (group !== 'staged') {
      const deleting = group === 'untracked';
      const label = deleting
        ? (selectedFiles ? `Delete ${paths.length} untracked files…` : 'Delete untracked file…')
        : (selectedFiles ? `Discard changes in ${scope}…` : 'Discard unstaged changes…');
      items.push({
        label,
        danger: true, disabled: !!writeReason, reason: writeReason,
        action: () => deleting ? ondelete(paths) : ondiscard(paths),
      });
    }
    return items;
  }
</script>

<header class="files-toolbar">
  <h2>Commit</h2>
  <div class="file-tools">
    <button class="tool-button" aria-label="Tree view" title={tree ? 'Show files as a list' : 'Show files as a tree'}
      aria-pressed={tree} onclick={() => tree = !tree}>
      {#if tree}<List size={15} />{:else}<ListTree size={15} />{/if}
    </button>
    {#if !operation}
      <button class="tool-button" aria-label="Select files" title="Select files" aria-pressed={choosing} disabled={locked}
        onclick={() => { choosing = !choosing; selected = {}; }}><ListChecks size={15} /></button>
    {/if}
    <ActionContextMenu label="Export patch" items={patchExportItems(checkoutStore.id, checkoutStore.changedFiles, [checkoutStore.selectedFile])}>
      {#snippet children(openAt)}
        <button class="tool-button" aria-label="Export patch" title="Export patch" aria-haspopup="menu"
          disabled={locked || !visibleFiles.some(file => !file.conflicts && file.path === checkoutStore.selectedFile && file.staged === (checkoutStore.selectedArea === 'staged'))}
          onclick={(event) => openAt(event.currentTarget)}><SquareArrowOutUpRight size={14} /></button>
      {/snippet}
    </ActionContextMenu>
  </div>
</header>
<div class="changed-filter">
  <SearchInput id="changedFileSearch" shortcut="/" bind:value={query} label="Find changed files" placeholder="Filter files…" onkeydown={navigateRows} />
  <button class="filter-action" title="Review discard for shown tracked unstaged files"
    disabled={!discardable.length || (collapsed.unstaged && !filter) || operation || locked} onclick={discardShown}>Discard…</button>
</div>
{#if !operation}
  <div class="staging-options">
    <label>After staging files
      <select value={afterStaging} onchange={(event) => {
        afterStaging = event.currentTarget.value as AfterStaging;
        localStorage.setItem(stagingPreferenceKey, afterStaging);
      }}>
        <option value="follow">Follow staged</option>
        <option value="next">Next unstaged</option>
        <option value="keep">Keep preview</option>
      </select>
    </label>
    {#if showUndo}<button title={undoPaths?.join('\n')} class="filter-action" disabled={locked} onclick={undoStaging}>Undo staging</button>{/if}
  </div>
{/if}
{#if reviewArea && !operation}
  <div class="review-filter">
    <span>{reviewArea === 'partial' ? 'Partially staged files' : 'Staged files'}</span>
    <button onclick={() => reviewArea = null}>Show all</button>
  </div>
{/if}

<div class="changed-files-scroll" bind:this={fileList}>
  {#snippet row(file: ChangedFile, group: Group, selectedPaths: string[], inTree = false)}
    {@const area = file.staged ? 'staged' : 'unstaged'}
    {@const slash = file.path.lastIndexOf('/')}
    {@const directory = file.path.slice(0, slash + 1)}
    {@const name = file.path.slice(slash + 1)}
    {@const current = checkoutStore.selectedFile === file.path && checkoutStore.selectedArea === area}
    {@const partial = file.staged ? unstagedPaths.has(file.path) : stagedPaths.has(file.path)}
    {@const partialLabel = `${rowIds}-${group}-${encodeURIComponent(file.path)}-partial`}
    {@const paths = selectedPaths.includes(file.path) ? selectedPaths : [file.path]}
    <ActionContextMenu items={menuFor(file, group, paths)} label={`Actions for ${paths.length > 1 ? `${paths.length} selected ${group} files` : `${file.path} · ${groupTitle[group]}`}`}>
    <div class="changed-file-row" class:current>
      {#if choosing && !file.conflicts && !operation}
        <input type="checkbox" checked={selected[group]?.includes(file.path) ?? false}
          aria-label={`Select ${group} ${file.path}`} disabled={locked}
          onchange={(event) => toggleSelection(group, file.path, event.currentTarget.checked)} />
      {/if}
      <button
        class="changed-file"
        class:selected={current}
        title={file.path}
        data-path={file.path}
        data-group={group}
        data-conflict={file.conflicts}
        aria-haspopup="menu"
        aria-current={current ? 'true' : undefined}
        aria-label={file.conflicts ? `Resolve conflict in ${file.path}` : file.path}
        aria-describedby={partial ? partialLabel : undefined}
        aria-keyshortcuts={file.conflicts ? undefined : 'Space F4'}
        draggable={!file.conflicts && !locked && !operation}
        ondragstart={(event) => startDrag(event, file, group)}
        ondragend={endDrag}
        onkeydown={(event) => {
          if (!file.conflicts && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            if (event.key === ' ') {
              event.preventDefault();
              if (!event.repeat) void changeStaging(group, paths, paths.length === 1 ? file : undefined);
              return;
            }
            if (event.key === 'F4') {
              event.preventDefault();
              openDiff(file, area);
              return;
            }
          }
          navigateRows(event, event.currentTarget);
        }}
        onclick={() => selectFile(file, area)}
        ondblclick={() => { if (!file.conflicts) openDiff(file, area); }}
      >
        <FileCode2 size={14} strokeWidth={1.7} class="file-icon" />
        <span class="file-name" class:untracked={file.untracked} class:conflicted={file.conflicts}>{name}</span>
        {#if !inTree && directory}<span class="file-directory">{directory}</span>{/if}
        {#if partial}<span class="partial-mark" aria-hidden="true">Partial</span>{/if}
        <span class="status-mark" class:added={file.status === 'A' || file.untracked}
          class:conflicted={file.conflicts || file.status === 'D'}>{file.untracked ? '?' : (file.status ?? 'M')}</span>
      </button>
      {#if partial}<span id={partialLabel} class="sr-only">{file.staged ? 'Partially staged. Also has unstaged changes.' : 'Partially staged. Also has staged changes.'}</span>{/if}
      {#if !file.conflicts && !operation}
        <button class="file-action" title={`${file.staged ? 'Unstage' : 'Stage'} file: ${file.path}`}
          aria-label={`${file.staged ? 'Unstage' : 'Stage'} ${file.path}`} disabled={locked} onclick={() => changeStaging(group, [file.path], file)}>
          {#if file.staged}<Minus size={14} />{:else}<Plus size={14} />{/if}
        </button>
        {#if file.untracked}
          <button class="file-action delete-action" title={`Delete untracked file: ${file.path}`} aria-label={`Delete untracked file: ${file.path}`}
            disabled={locked} onclick={() => ondelete([file.path])}><Trash2 size={13} /></button>
        {/if}
      {/if}
    </div>
    </ActionContextMenu>
  {/snippet}

  {#snippet renderNode(node: FileTreeNode, group: Group, selectedPaths: string[])}
    {#if node.folder}
      <details open>
        <summary><ChevronRight size={13} class="folder-chevron" /><FolderOpen size={14} />{node.name}</summary>
        <div class="tree-children">
          {#each node.children as child (child.path)}{@render renderNode(child, group, selectedPaths)}{/each}
        </div>
      </details>
    {/if}
    {#if node.file}{@render row(node.file, group, selectedPaths, true)}{/if}
  {/snippet}

  {#each visibleGroups as { group, matches } (group)}
    {@const paths = matches.filter(file => selected[group]?.includes(file.path)).map(file => file.path)}
    {@const expanded = !collapsed[group] || !!filter || (!!reviewArea && !operation)}
    <section class="change-group" class:drop-target={dragTarget === group} aria-label={groupTitle[group]}
      ondragover={(event) => dragOver(event, group)}
      ondragleave={(event) => { if (dragTarget === group && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) dragTarget = undefined; }}
      ondrop={(event) => dropFile(event, group)}>
      <header>
        <button class="group-toggle" aria-expanded={expanded} disabled={!!filter || (!!reviewArea && !operation)}
          onclick={() => collapsed[group] = !collapsed[group]}>
          {#if expanded}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
          <span>{groupTitle[group]}</span>
          <span class="group-count">{matches.length}</span>
        </button>
        {#if group !== 'conflicts' && !operation && !choosing && matches.length}
          {@const action = `${group === 'staged' ? 'Unstage' : 'Stage'} ${filter ? 'shown' : 'all'} ${group} files`}
          <button class="file-action" aria-label={action} title={matches.length > 200 ? 'Select up to 200 files to stage or unstage together' : action}
            disabled={locked || matches.length > 200} onclick={() => changeStaging(group, matches.map(file => file.path))}>
            {#if group === 'staged'}<Minus size={14} />{:else}<Plus size={14} />{/if}
          </button>
        {/if}
      </header>
      <div hidden={!expanded}>
        {#if choosing && group !== 'conflicts' && !operation}
          <div class="batch-tools">
            <label><input type="checkbox" checked={paths.length === matches.length} disabled={locked || matches.length > 200}
              onchange={(event) => selected[group] = event.currentTarget.checked ? matches.map(file => file.path) : []} /> Select shown</label>
            <button disabled={!paths.length || paths.length > 200 || locked} onclick={() => changeStaging(group, paths)}>
              {group === 'staged' ? 'Unstage selected' : 'Stage selected'}
            </button>
            {#if group === 'untracked'}
              <button disabled={!paths.length || locked} onclick={() => ondelete(paths)}>Delete selected…</button>
            {/if}
            <ActionContextMenu label="Export selected" items={patchExportItems(checkoutStore.id, checkoutStore.changedFiles, paths)}>
              {#snippet children(openAt)}
                <button disabled={!paths.length || locked} aria-haspopup="menu" onclick={(event) => openAt(event.currentTarget)}>Export selected</button>
              {/snippet}
            </ActionContextMenu>
          </div>
        {/if}
        {#if tree}
          {#key !!filter}
            {#each buildFileTree(matches) as node (node.path)}{@render renderNode(node, group, paths)}{/each}
          {/key}
        {:else}
          {#each matches as file (file.path)}{@render row(file, group, paths)}{/each}
        {/if}
      </div>
    </section>
  {:else}
    <p class="list-empty">{filter ? 'No matching files' : reviewArea && !operation ? 'No files to review' : checkoutStore.status ? 'No local changes' : 'Loading changes…'}</p>
  {/each}
</div>

<style>
  .files-toolbar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    height: 34px;
    padding: 0 8px 0 12px;
    border-bottom: 1px solid var(--color-line);
    background: var(--color-panel);
  }
  h2 { margin: 0; font-size: 13px; font-weight: 600; }
  .file-tools, .changed-filter, .review-filter, .batch-tools { display: flex; align-items: center; gap: 4px; }
  .staging-options { display: flex; align-items: center; justify-content: space-between; padding: 3px 8px; gap: 4px; flex-wrap: wrap; }
  .staging-options label { display: flex; align-items: center; gap: 6px; color: var(--color-muted); font-size: 12px; }
  .staging-options select { color: var(--color-text); font-size: 12px; }
  .tool-button, .file-action {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border-radius: 4px;
    color: var(--color-muted);
  }
  .tool-button[aria-pressed=true], .tool-button:hover:enabled, .file-action:hover:enabled {
    color: var(--color-text);
    background: var(--color-raised);
  }
  .changed-filter { padding: 5px 8px; border-bottom: 1px solid var(--color-line); }
  .changed-filter :global(.search-input) { flex: 1; min-width: 0; height: 26px; }
  .filter-action, .batch-tools button, .review-filter button {
    padding: 3px 5px;
    border-radius: 4px;
    white-space: nowrap;
    font-size: 12px;
  }
  .filter-action, .batch-tools { color: var(--color-muted); }
  .filter-action:hover:enabled, .batch-tools button:hover:enabled, .review-filter button:hover {
    background: var(--color-raised);
    color: var(--color-text);
  }
  .review-filter { justify-content: space-between; padding: 4px 8px 4px 12px; font-size: 12px; color: var(--color-muted); }
  .review-filter button { color: var(--color-accent); }
  .changed-files-scroll { flex: 1; min-height: 0; overflow: auto; padding: 3px 4px; }
  .change-group > header { display: flex; align-items: center; gap: 2px; height: 28px; padding-right: 3px; }
  .group-toggle {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 5px;
    height: 26px;
    min-width: 0;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 13px;
    font-weight: 600;
    text-align: left;
  }
  .group-toggle:disabled { opacity: 1; cursor: default; }
  .group-toggle:hover:enabled { background: var(--color-raised); }
  .group-toggle :global(svg), .group-count { color: var(--color-muted); }
  .group-count { font-size: 11px; font-weight: 400; }
  .changed-file-row {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 26px;
    padding-right: 3px;
    border-radius: 4px;
  }
  .changed-file-row:hover { background: var(--color-raised); }
  .changed-file-row.current { background: var(--color-selection); }
  .changed-file-row > input, .batch-tools input {
    width: 13px;
    height: 13px;
    min-height: 0;
    padding: 0;
    accent-color: var(--color-accent);
  }
  .changed-file-row > input { margin: 0 0 0 7px; }
  .changed-file {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 6px;
    height: 26px;
    min-width: 0;
    padding: 0 3px 0 20px;
    text-align: left;
    white-space: nowrap;
  }
  .changed-file:focus-visible { border-radius: 4px; }
  .changed-file-row > input + .changed-file { padding-left: 5px; }
  .changed-file :global(.file-icon) { flex: none; color: var(--color-accent); }
  .file-name, .file-directory { overflow: hidden; text-overflow: ellipsis; }
  .file-name { flex: 0 1 auto; }
  .file-directory { flex: 1 2 0; color: var(--color-muted); font-size: 12px; }
  .status-mark {
    flex: none;
    margin-left: auto;
    color: var(--color-accent);
    font-size: 10px;
    line-height: 14px;
  }
  .status-mark.added { color: var(--color-green); }
  .file-name.untracked { color: var(--color-muted); }
  .status-mark.conflicted, .file-name.conflicted, .delete-action:hover:enabled { color: var(--color-red); }
  .partial-mark { flex: none; color: var(--color-muted); font-size: 10px; }
  .drop-target { outline: 1px solid var(--color-accent); outline-offset: -1px; border-radius: 4px; }
  .batch-tools { flex-wrap: wrap; padding: 2px 4px 2px 6px; }
  .batch-tools label { display: flex; align-items: center; gap: 3px; font-size: 12px; white-space: nowrap; }
  details summary {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 6px 0 13px;
    color: var(--color-muted);
    cursor: pointer;
  }
  details[open] > summary :global(.folder-chevron) { transform: rotate(90deg); }
  .tree-children { padding-left: 12px; }
  .list-empty { padding: 9px 8px; margin: 0; color: var(--color-muted); }
</style>
