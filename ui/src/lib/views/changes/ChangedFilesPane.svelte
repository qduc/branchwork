<script lang="ts">
  import { readSetting, saveSetting } from '../../stores/storage';
  import { sharedFolders } from '../../sharedFolders';
  import { copyText } from '../../clipboard';
  import { tick, type Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { ChevronDown, ChevronRight, FileCode2, FolderOpen, List, ListChecks, ListTree, Minus, Plus, SquareArrowOutUpRight, Trash2 } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { toolTabs } from '../../stores/toolTabs.svelte';
  import { buildFileTree, type FileTreeNode } from '../../git/file-tree';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import type { MenuItem } from '../../components/ui/ActionDropdown.svelte';
  import type { ChangedFile } from '../../types/git';
  import { toasts } from '../../stores/toast.svelte';
  import { patchExportItems, type PatchArea } from '../../git/patchExport';

  type Area = 'staged' | 'unstaged';
  type Group = Area | 'conflicts' | 'untracked';
  const groupOrder: Group[] = ['conflicts', 'unstaged', 'staged', 'untracked'];
  const groupTitle = { conflicts: 'Conflicts', unstaged: 'Unstaged', staged: 'Staged', untracked: 'Untracked' };
  type AfterStaging = 'follow' | 'next' | 'keep';
  const stagingPreferenceKey = 'branchwork.after-staging';
  function savedAfterStaging(): AfterStaging {
    const value = readSetting(stagingPreferenceKey);
    return value === 'next' || value === 'keep' ? value : 'follow';
  }

  let { composer, onaction, ondelete, ondiscard, onexpand, onselect, onkeeppreview, visibleFiles,
    query = $bindable(''), reviewArea = $bindable(null) }: {
    composer: Snippet<[shownStaged: number]>;
    onaction: (action: string) => void;
    ondelete: (paths: string[]) => void;
    ondiscard: (paths: string[]) => void;
    onexpand: () => void;
    onselect: () => void;
    onkeeppreview: (preview: { patch: string; file: string; staged: boolean } | undefined) => void;
    visibleFiles: ChangedFile[];
    query?: string;
    reviewArea?: 'staged' | 'partial' | null;
  } = $props();

  let tree = $state(false);
  let choosing = $state(false);
  let selected = $state<Partial<Record<Group, string[]>>>({});
  let collapsed = $state<Partial<Record<Group, boolean>>>({});
  const folded = new SvelteSet<string>();
  let afterStaging = $state(savedAfterStaging());
  let dragged = $state<{ file: ChangedFile; group: Group }>();
  let dragTarget = $state<Group>();
  let selectionVersion = 0;
  let fileList: HTMLDivElement;

  // Only the four static Lucide icons below become masks. Reusing each drawing
  // as an image avoids styling a separate SVG tree for every file and action.
  function rowIcons(list: HTMLDivElement) {
    const serializer = new XMLSerializer();
    for (const icon of list.querySelectorAll<SVGElement>(':scope > .row-icons > svg[data-row-icon]')) {
      const svg = encodeURIComponent(serializer.serializeToString(icon));
      list.style.setProperty(`--row-${icon.dataset.rowIcon}`, `url("data:image/svg+xml,${svg}")`);
    }
  }

  const all = $derived(checkoutStore.changedFiles);
  const shared = $derived(sharedFolders(all.map(({ path }) => ({ path, name: path.slice(path.lastIndexOf('/') + 1) })), '/'));
  const currentRef = $derived(checkoutStore.status?.currentRef);
  const operation = $derived(!!checkoutStore.action?.operation);
  const locked = $derived(checkoutStore.staging || checkoutStore.busy);
  const filter = $derived(query.trim().toLowerCase());
  // A review reveals every matching file without changing the saved folds.
  const reveal = $derived(!!filter || (!!reviewArea && !operation));
  const groups = $derived({
    conflicts: all.filter(file => file.conflicts),
    unstaged: all.filter(file => !file.conflicts && !file.staged && !file.untracked),
    staged: all.filter(file => file.staged),
    untracked: all.filter(file => file.untracked)
  });
  const unstagedPaths = $derived(new Set([...groups.unstaged, ...groups.untracked].map(file => file.path)));
  const stagedPaths = $derived(new Set(groups.staged.map(file => file.path)));
  const rowIds = $props.id();
  function descriptionId(group: Group, partial: boolean, multiple: boolean) {
    return `${rowIds}-${group}${partial ? '-partial' : ''}${multiple ? '-selection' : ''}`;
  }
  const visibleSet = $derived(new Set(visibleFiles));
  const undoPaths = $derived(checkoutStore.undoStagingPaths);
  const visibleGroups = $derived.by(() => {
    const order = reviewArea && !operation ? ['staged'] as const : groupOrder;
    return order.map(group => {
      const matches = groups[group].filter(file => visibleSet.has(file));
      const expanded = !collapsed[group] || reveal;
      const shown = new Set<string>();
      if (expanded) {
        for (const { path } of matches) {
          if (tree && !reveal && folded.size && [...path.matchAll(/\//g)].some(({ index }) =>
            folded.has(`${group}:${path.slice(0, index)}`))) continue;
          shown.add(path);
        }
      }
      const paths = (selected[group] ?? []).filter(path => shown.has(path));
      return { group, matches, expanded, shown, paths };
    }).filter(({ group, matches }) => matches.length > 0 || canDrop(group));
  });
  const checkedPaths = $derived(new Map(visibleGroups.map(({ group, paths }) => [group, new Set(paths)])));
  const stagedShown = $derived(visibleGroups.find(item => item.group === 'staged')?.shown);
  const showUndo = $derived(undoPaths?.every(path => stagedShown?.has(path)));
  const discardable = $derived(visibleGroups.find(item => item.group === 'unstaged')?.shown);
  const selectedCount = $derived(groupOrder.reduce((count, group) => count + (selected[group]?.length ?? 0), 0));
  const visibleCount = $derived(visibleGroups.reduce((count, item) => count + item.paths.length, 0));
  const hiddenCount = $derived(selectedCount - visibleCount);

  function selectShown(group: Group, paths: Set<string>, checked: boolean) {
    choosing = true;
    const hidden = (selected[group] ?? []).filter(path => !paths.has(path));
    selected[group] = checked ? [...hidden, ...paths] : hidden;
  }

  function deselectHidden() {
    selected = Object.fromEntries(visibleGroups.map(({ group, paths }) => [group, paths]));
  }

  $effect(() => {
    checkoutStore.id;
    currentRef;
    operation;
    choosing = false;
    selected = {};
    collapsed = {};
    folded.clear();
    dragged = undefined;
    dragTarget = undefined;
  });

  $effect(() => {
    // A path that leaves a group must not become checked again if it later returns.
    for (const group of groupOrder) {
      const checked = selected[group];
      if (!checked?.length) continue;
      const remaining = new Set(groups[group].map(file => file.path));
      const kept = checked.filter(path => remaining.has(path));
      if (kept.length !== checked.length) selected[group] = kept;
    }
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
    return Array.from(fileList.querySelectorAll<HTMLButtonElement>('.changed-file'));
  }

  // On a repository round trip the original opener is gone. Track the
  // visible row while the editor is open, then follow it through refresh.
  let resolving: { checkout: string; file: string; index: number } | undefined;
  $effect(() => {
    const checkout = checkoutStore.id;
    const tab = toolTabs.active(checkout);
    const loading = checkoutStore.loading;
    const previous = resolving;
    if (tab || !loading) resolving = undefined;
    if (tab?.kind === 'conflict' && !loading) {
      const index = conflictRows().findIndex(row => row.dataset.path === tab.file);
      if (index >= 0) resolving = { checkout, file: tab.file, index };
      return;
    }
    if (tab || !previous || previous.checkout !== checkout || fileList.closest('[inert]') ||
        document.activeElement !== document.body) return;
    const rows = conflictRows();
    const opener = rows.find(row => row.dataset.path === previous.file);
    if (loading && !opener) return;
    const next = opener ?? rows[Math.min(previous.index, rows.length - 1)];
    (next ?? document.getElementById('reviewRecovery') ?? document.getElementById('changedFileSearch'))?.focus();
  });

  function conflictRows() {
    return visibleRows().filter(row => row.dataset.conflict === 'true');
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
    if (!discardable?.size || operation || locked) return;
    if (discardable.size > 200) {
      toasts.notify('Filter the list or select up to 200 tracked files to discard together.', 'warning');
      return;
    }
    ondiscard([...discardable]);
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
    if (locked || operation || !paths.length) return;
    // Bulk Git pathspecs travel on stdin. Never split a selection into partial writes.
    if (!file && new TextEncoder().encode(paths.join('\0')).length > 16 * 1024 * 1024) {
      toasts.notify('The paths exceed 16 MiB. Filter the list or select fewer files.', 'error');
      return;
    }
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
    try {
      if (file) {
        if (file.staged) await checkoutStore.unstage(file.path);
        else await checkoutStore.stage(file.path);
      } else {
        await checkoutStore.stageBatch(paths, group === 'staged');
      }
      if (fileList?.isConnected && checkoutStore.id === checkout) {
        const moved = new Set(paths);
        selected[group] = selected[group]?.filter(path => !moved.has(path)) ?? [];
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
    try {
      await checkoutStore.undoStaging();
      if (checkoutStore.id === checkout) onkeeppreview(undefined);
    } catch (cause) {
      toasts.notifyError(cause);
    }
    await tick();
    if (fileList?.isConnected && checkoutStore.id === checkout && document.activeElement === document.body && opener !== document.body) {
      (visibleRows().find(row => row.classList.contains('selected')) ?? document.getElementById('changedFileSearch'))?.focus();
    }
  }

  function exportItems(paths: string[], group?: Group, reason?: string): MenuItem[] {
    if (!paths.length) return [];
    if (reviewArea && !operation) return patchExportItems(checkoutStore.id, paths, ['staged'], reason);
    if (group) {
      const staged = group === 'staged';
      const other = staged ? unstagedPaths : stagedPaths;
      const area = staged ? 'staged' : 'unstaged';
      return patchExportItems(checkoutStore.id, paths, paths.some(path => other.has(path)) ? [area, 'combined'] : [area], reason);
    }
    const [path] = paths;
    const areas: PatchArea[] = [];
    if (stagedPaths.has(path)) areas.push('staged');
    if (unstagedPaths.has(path)) areas.push('unstaged');
    areas.push('working');
    return patchExportItems(checkoutStore.id, paths, areas, reason);
  }

  const currentExports = $derived(!locked && visibleGroups.some(({ group, shown }) =>
    group !== 'conflicts' && (group === 'staged') === (checkoutStore.selectedArea === 'staged') && shown.has(checkoutStore.selectedFile)
  ) ? exportItems([checkoutStore.selectedFile]) : []);

  function buildMenu(group: Group, paths: string[], options: {
    file?: ChangedFile;
    scope: string;
    checked: boolean;
    collection: boolean;
  }): MenuItem[] {
    const { file, scope, checked, collection } = options;
    const area = group === 'staged' ? 'staged' : 'unstaged';
    const multiple = paths.length > 1;
    const conflicts = group === 'conflicts' || !!file?.conflicts;
    const inspect = !!file && (collection ? paths.length === 1 : true);
    const busyReason = locked ? 'Wait for the current action to finish.' : undefined;
    const writeReason = operation ? 'Finish the current Git operation first.' : busyReason;
    const limit = paths.length > 200 ? 'Select up to 200 files for this action.' : undefined;
    const reviewReason = writeReason ?? limit;
    const items: MenuItem[] = [];
    if (inspect && file) {
      items.push({
        label: conflicts ? 'Resolve conflict…' : multiple ? 'Show diff for this file' : 'Show diff',
        action: () => selectFile(file, area),
      });
    }
    items.push({
      label: collection ? (multiple ? 'Copy file paths' : 'Copy file path') : (multiple ? 'Copy selected file paths' : 'Copy file path'),
      action: () => copyText(paths.join('\n'), multiple ? 'Paths' : 'Path'),
    });
    if (conflicts) return items;
    if (inspect && file) {
      items.push({ label: 'Expand diff', action: () => openDiff(file, area) });
    }
    items.push(...exportItems(paths, checked ? group : undefined, busyReason ?? limit), { divider: true, label: '' }, {
      label: `${area === 'staged' ? 'Unstage' : 'Stage'} ${scope}`,
      disabled: !!writeReason, reason: writeReason,
      action: () => void changeStaging(group, paths, collection || multiple ? undefined : file),
    });
    if (group !== 'staged') {
      const deleting = group === 'untracked';
      const label = deleting
        ? (multiple ? `Delete ${paths.length} untracked files…` : 'Delete untracked file…')
        : (multiple ? `Discard changes in ${scope}…` : 'Discard unstaged changes…');
      items.push({
        label,
        danger: true, disabled: !!reviewReason, reason: reviewReason,
        action: () => deleting ? ondelete(paths) : ondiscard(paths),
      });
    }
    return items;
  }

  function menuFor(file: ChangedFile, group: Group, paths: string[], checked: boolean): MenuItem[] {
    return buildMenu(group, paths, {
      file, scope: paths.length > 1 ? `${paths.length} selected files` : 'file', checked, collection: false,
    });
  }

  // A group or folder targets every matching file inside it, even when folded.
  function collectionMenu(group: Group, paths: string[], file?: ChangedFile): MenuItem[] {
    if (!paths.length) return [];
    return buildMenu(group, paths, {
      file, scope: paths.length > 1 ? `${paths.length} files` : 'file', checked: true, collection: true,
    });
  }

  function folderPaths(node: FileTreeNode): string[] {
    return node.children.flatMap(child => child.file ? [child.file.path] : folderPaths(child));
  }

  function folderFile(node: FileTreeNode): ChangedFile | undefined {
    for (const child of node.children) {
      if (child.file) return child.file;
      const file = folderFile(child);
      if (file) return file;
    }
    return undefined;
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
    <ActionContextMenu label="Export patch" items={currentExports}>
      {#snippet children(openAt)}
        <button class="tool-button" aria-label="Export patch" title="Export patch" aria-haspopup="menu"
          disabled={!currentExports.length}
          onclick={(event) => openAt(event.currentTarget)}><SquareArrowOutUpRight size={14} /></button>
      {/snippet}
    </ActionContextMenu>
  </div>
</header>
<div class="changed-filter">
  <SearchInput id="changedFileSearch" shortcut="/" bind:value={query} label="Find changed files" onclear={() => query = ''} placeholder="Filter files…" onkeydown={navigateRows} />
  <button class="filter-action" title="Review discard for shown tracked unstaged files"
    disabled={!discardable?.size || operation || locked} onclick={discardShown}>Discard…</button>
</div>
{#if !operation}
  <div class="staging-options">
    <label>After staging files
      <select value={afterStaging} onchange={(event) => {
        afterStaging = event.currentTarget.value as AfterStaging;
        saveSetting(stagingPreferenceKey, afterStaging);
      }}>
        <option value="follow">Follow staged</option>
        <option value="next">Next unstaged</option>
        <option value="keep">Keep preview</option>
      </select>
    </label>
    {#if showUndo}<button title={undoPaths?.join('\n')} class="filter-action" disabled={locked} onclick={undoStaging}>Undo staging</button>{/if}
  </div>
{/if}
{#if choosing && selectedCount}
  <div class="review-filter selection-summary">
    <span role="status">
      {#if !hiddenCount}
        {visibleCount} selected
      {:else if visibleCount}
        {visibleCount} selected here · skipping {hiddenCount} hidden
      {:else}
        {hiddenCount === 1 ? 'The selected file is hidden' : `All ${hiddenCount} selected files are hidden`}
      {/if}
    </span>
    {#if hiddenCount}<button disabled={locked} onclick={deselectHidden}>Deselect hidden</button>{/if}
    {#if visibleCount}<button disabled={locked} onclick={() => selected = {}}>Clear selection</button>{/if}
  </div>
{/if}
{#if reviewArea && !operation}
  <div class="review-filter">
    <span>{reviewArea === 'partial' ? 'Partially staged files' : 'Staged files'}</span>
    <button onclick={() => reviewArea = null}>Show all</button>
  </div>
{/if}

<div class="changed-files-scroll" bind:this={fileList} use:rowIcons>
  <div class="row-icons" hidden>
    <FileCode2 data-row-icon="file" size={14} strokeWidth={1.7} />
    <Minus data-row-icon="minus" size={14} />
    <Plus data-row-icon="plus" size={14} />
    <Trash2 data-row-icon="delete" size={13} />
  </div>
  {#snippet row(file: ChangedFile, group: Group, selectedPaths: string[], inTree = false)}
    {@const area = file.staged ? 'staged' : 'unstaged'}
    {@const slash = file.path.lastIndexOf('/')}
    {@const directory = file.path.slice(0, slash + 1)}
    {@const name = file.path.slice(slash + 1)}
    {@const prefix = shared.get(name)}
    {@const current = checkoutStore.selectedFile === file.path && checkoutStore.selectedArea === area}
    {@const partial = file.staged ? unstagedPaths.has(file.path) : stagedPaths.has(file.path)}
    {@const canStage = !file.conflicts && !locked && !operation}
    {@const checked = checkedPaths.get(group)?.has(file.path) ?? false}
    {@const paths = checked ? selectedPaths : [file.path]}
    <ActionContextMenu items={menuFor(file, group, paths, checked)} label={`Actions for ${paths.length > 1 ? `${paths.length} selected ${group} files` : `${file.path} · ${groupTitle[group]}`}`}>
    <div class="changed-file-row" class:current class:related={!!reviewArea && !operation && partial && checkoutStore.selectedFile === file.path}>
      {#if choosing && !file.conflicts && !operation}
        <label class="file-check">
          <input type="checkbox" {checked}
            aria-label={`Select ${group} ${file.path}`} disabled={locked}
            onchange={(event) => toggleSelection(group, file.path, event.currentTarget.checked)} />
        </label>
      {/if}
      <div class="file-details">
        <button
          class="changed-file"
          class:selected={current}
          title={file.path}
          data-path={file.path}
          data-group={group}
          data-conflict={file.conflicts}
          aria-current={current ? 'true' : undefined}
          aria-label={file.conflicts ? `Resolve conflict in ${file.path}` : file.path}
          aria-describedby={descriptionId(group, partial, paths.length > 1)}
          aria-keyshortcuts={file.conflicts ? 'Shift+F10' : canStage ? 'Shift+F10 Space F4 Control+A Meta+A' : 'Shift+F10 F4'}
          draggable={!file.conflicts && !locked && !operation}
          ondragstart={(event) => startDrag(event, file, group)}
          ondragend={endDrag}
          onkeydown={(event) => {
            if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a'
              && !file.conflicts && !operation && !locked) {
              event.preventDefault();
              const shown = visibleGroups.find(item => item.group === group)?.shown;
              if (shown?.size) selectShown(group, shown, true);
              return;
            }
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
          <span class="file-name" class:untracked={file.untracked} class:conflicted={file.conflicts}>{name}</span>
        </button>
        {#if !inTree && directory}
          <span class="file-directory" class:distinct={prefix !== undefined} aria-hidden="true">{prefix ? '…/' + directory.slice(prefix.length) : directory}</span>
        {/if}
        {#if partial}<span class="partial-mark" aria-hidden="true">Partial</span>{/if}
        <span class="status-mark" class:added={file.status === 'A' || file.untracked}
          class:conflicted={file.conflicts || file.status === 'D'}>{file.untracked ? '?' : (file.status ?? 'M')}</span>
      </div>
      {#if !file.conflicts && !operation}
        <button class="file-action" class:unstage={file.staged} title={`${file.staged ? 'Unstage' : 'Stage'} file: ${file.path}`}
          aria-label={`${file.staged ? 'Unstage' : 'Stage'} ${file.path}`} disabled={locked} onclick={() => changeStaging(group, [file.path], file)}></button>
        {#if file.untracked}
          <button class="file-action delete-action" title={`Delete untracked file: ${file.path}`} aria-label={`Delete untracked file: ${file.path}`}
            disabled={locked} onclick={() => ondelete([file.path])}></button>
        {/if}
      {/if}
    </div>
    </ActionContextMenu>
  {/snippet}

  {#snippet renderNode(node: FileTreeNode, group: Group, selectedPaths: string[])}
    {#if node.folder}
      {@const key = `${group}:${node.path}`}
      {@const open = reveal || !folded.has(key)}
      {@const paths = folderPaths(node)}
      <ActionContextMenu items={collectionMenu(group, paths, folderFile(node))}
        label={`Actions for folder ${node.path} · ${groupTitle[group]}`}>
        {#snippet children(openAt)}
          <button class="folder" aria-expanded={open} disabled={reveal} title={node.path}
            aria-keyshortcuts="Shift+F10"
            onclick={() => open ? folded.add(key) : folded.delete(key)}>
            <ChevronRight size={13} class="folder-chevron" /><FolderOpen size={14} />{node.name}
          </button>
        {/snippet}
      </ActionContextMenu>
      {#if open}
        <div class="tree-children">
          {#each node.children as child (child.path)}{@render renderNode(child, group, selectedPaths)}{/each}
        </div>
      {/if}
    {/if}
    {#if node.file}{@render row(node.file, group, selectedPaths, true)}{/if}
  {/snippet}

  {#each visibleGroups as { group, matches, expanded, shown, paths } (group)}
    {@const groupPaths = matches.map(file => file.path)}
    <section class="change-group" class:drop-target={dragTarget === group} aria-label={groupTitle[group]}
      ondragover={(event) => dragOver(event, group)}
      ondragleave={(event) => { if (dragTarget === group && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) dragTarget = undefined; }}
      ondrop={(event) => dropFile(event, group)}>
      <ActionContextMenu items={collectionMenu(group, groupPaths, matches[0])}
        label={`Actions for ${groupTitle[group]} · ${groupPaths.length} ${groupPaths.length === 1 ? 'file' : 'files'}`}>
        {#snippet children(openAt)}
          <header>
            <button class="group-toggle" aria-expanded={expanded} disabled={reveal}
              aria-keyshortcuts="Shift+F10"
              onclick={() => collapsed[group] = !collapsed[group]}>
              {#if expanded}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
              <span>{groupTitle[group]}</span>
              <span class="group-count">{matches.length}</span>
            </button>
            {#if group !== 'conflicts' && !operation && !choosing && matches.length}
              {@const action = `${group === 'staged' ? 'Unstage' : 'Stage'} ${filter || shown.size !== matches.length ? 'shown' : 'all'} ${group} files`}
              <button class="file-action" aria-label={action} title={action}
                disabled={locked || !shown.size} onclick={() => changeStaging(group, [...shown])}>
                {#if group === 'staged'}<Minus size={14} />{:else}<Plus size={14} />{/if}
              </button>
            {/if}
          </header>
        {/snippet}
      </ActionContextMenu>
      {#if expanded}
        <!-- Rows in a group share the same instructions for each partial and selection state. -->
        {#each [false, true] as partial}
          {#each paths.length > 1 ? [false, true] : [false] as multiple}
            <span id={descriptionId(group, partial, multiple)} hidden>
              {#if group !== 'conflicts'}
                {group === 'untracked' ? 'Untracked file' : `${groupTitle[group]} changes`}.
                {#if partial}{group === 'staged' ? 'Unstaged edits remain.' : 'Some edits are staged.'}{/if}
                Enter previews.
                {#if !locked && !operation}Space {group === 'staged' ? 'unstages' : 'stages'} {multiple ? `${paths.length} selected files` : 'this file'}.{/if}
              {/if}
              Shift+F10 for actions.
            </span>
          {/each}
        {/each}
        {#if choosing && group !== 'conflicts' && !operation}
          {@const exports = locked || paths.length > 200 ? [] : exportItems(paths, group)}
          <div class="batch-tools">
            <label><input type="checkbox" checked={!!shown.size && paths.length === shown.size}
              indeterminate={paths.length > 0 && paths.length < shown.size} disabled={locked || !shown.size}
              onchange={(event) => selectShown(group, shown, event.currentTarget.checked)} /> Select shown</label>
            <button disabled={!paths.length || locked} onclick={() => changeStaging(group, paths)}>
              {group === 'staged' ? 'Unstage selected' : 'Stage selected'}{#if paths.length}{' '}({paths.length}){/if}
            </button>
            {#if group === 'untracked'}
              <button disabled={!paths.length || paths.length > 200 || locked} onclick={() => ondelete(paths)}>Delete selected…</button>
            {:else if group === 'unstaged'}
              <button disabled={!paths.length || paths.length > 200 || locked} onclick={() => ondiscard(paths)}>Discard selected…</button>
            {/if}
            <ActionContextMenu label="Export selected" items={exports}>
              {#snippet children(openAt)}
                <button disabled={!exports.length} aria-haspopup="menu" onclick={(event) => openAt(event.currentTarget)}>Export selected</button>
              {/snippet}
            </ActionContextMenu>
            {#if paths.length > 200}<span class="limit">Select up to 200 files for export{group === 'unstaged' ? ' or discard' : group === 'untracked' ? ' or deletion' : ''}.</span>{/if}
          </div>
        {/if}
        {#if tree}
          {#key !!filter}
            {#each buildFileTree(matches) as node (node.path)}{@render renderNode(node, group, paths)}{/each}
          {/key}
        {:else}
          {#each matches as file (file.path)}{@render row(file, group, paths)}{/each}
        {/if}
      {/if}
    </section>
  {:else}
    <p class="list-empty">{filter ? 'No matching files' : reviewArea && !operation ? 'No files to review' : checkoutStore.status ? 'No local changes' : 'Loading changes…'}</p>
  {/each}
</div>
{@render composer(stagedShown?.size ?? 0)}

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
  .change-group header { display: flex; align-items: center; gap: 2px; height: 28px; padding-right: 3px; }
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
  .group-count { font-size: 12px; font-weight: 400; }
  .changed-file-row {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 26px;
    padding-right: 3px;
    border-radius: 4px;
  }
  .changed-file-row:hover { background: var(--color-raised); }
  .changed-file-row.current, .changed-file-row.related { background: color-mix(in srgb, var(--color-text) 12%, transparent); }
  .changed-file-row.current:focus-within { background: var(--color-selection); }
  .file-check input, .batch-tools input {
    width: 13px;
    height: 13px;
    min-height: 0;
    padding: 0;
    accent-color: var(--color-accent);
  }
  /* Give the whole selection gutter to the checkbox without moving the file icon.
     The gutter matches the 20px reserve .file-details drops in selection mode. */
  .file-check { flex: 0 0 20px; height: 100%; align-items: center; padding-left: 7px; }
  .file-details {
    position: relative;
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
  .changed-file { display: flex; align-items: center; gap: 6px; min-width: 0; height: 100%; }
  /* Keep the full row clickable and draggable without appending metadata to the file name. */
  .changed-file::after { content: ''; position: absolute; inset: 0; z-index: 1; }
  .changed-file:focus-visible { border-radius: 4px; }
  .file-check + .file-details { padding-left: 0; }
  .changed-file::before, .changed-file-row .file-action::before {
    content: '';
    flex: none;
    width: 14px;
    height: 14px;
    background: currentColor;
    mask: var(--row-plus) center no-repeat;
  }
  .changed-file::before { background: var(--color-accent); mask-image: var(--row-file); }
  .changed-file-row .unstage::before { mask-image: var(--row-minus); }
  .changed-file-row .delete-action::before { width: 13px; height: 13px; mask-image: var(--row-delete); }
  @media (forced-colors: active) {
    /* The forced background color would otherwise erase the mask. */
    .changed-file::before, .changed-file-row .file-action::before {
      forced-color-adjust: none;
      background: ButtonText;
    }
    .changed-file-row .file-action:disabled::before { background: GrayText; }
  }
  .file-name, .file-directory { overflow: hidden; text-overflow: ellipsis; }
  .file-name { flex: 0 1 auto; }
  .file-directory { flex: 1 2 0; color: var(--color-muted); font-size: 12px; }
  .file-directory.distinct { flex: 1 0 min(38%, 12ch); }
  .status-mark {
    flex: none;
    margin-left: auto;
    color: var(--color-accent);
    font-size: 12px;
    line-height: 14px;
  }
  .status-mark.added { color: var(--color-green); }
  .file-name.untracked { color: var(--color-muted); }
  .status-mark.conflicted, .file-name.conflicted, .delete-action:hover:enabled { color: var(--color-red); }
  .partial-mark { flex: none; color: var(--color-muted); font-size: 12px; }
  .drop-target { outline: 1px solid var(--color-accent); outline-offset: -1px; border-radius: 4px; }
  .batch-tools { flex-wrap: wrap; padding: 2px 4px 2px 6px; }
  .batch-tools label { display: flex; align-items: center; gap: 3px; font-size: 12px; white-space: nowrap; }
  .selection-summary { flex-wrap: wrap; }
  .limit { font-size: 12px; }
  .folder {
    display: flex;
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 6px 0 13px;
    color: var(--color-muted);
    cursor: pointer;
  }
  .folder:hover { background: var(--color-raised); }
  .folder:disabled { opacity: 1; cursor: default; }
  .folder[aria-expanded=true] :global(.folder-chevron) { transform: rotate(90deg); }
  .tree-children { padding-left: 12px; }
  .list-empty { padding: 9px 8px; margin: 0; color: var(--color-muted); }
</style>
