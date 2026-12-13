<script lang="ts">
  import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, List, Pin, X } from '@lucide/svelte';
  import { tick } from 'svelte';
  import type { ChangedFile, LineInspectionTarget, PagedFilesResponse } from '../../types/git';
  import { BranchworkClient } from '../../api/client';
  import { closeDiffTab, closeDiffTabsAround, diffTabKey, getDiffReview, getDiffReviewFile, getDiffTabs, openDiffTab, rememberReviewFile, toggleReviewedFile, type CommitDiffEntry, type DiffReviewFile } from '../../stores/diffTabs.svelte';
  import DiffViewer from './DiffViewer.svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { toolTabs, toolTabTitle, type ToolTabEntry } from '../../stores/toolTabs.svelte';
  import RevisionTreeTab from './RevisionTreeTab.svelte';
  import LineInspectionTab from './LineInspectionTab.svelte';
  import ConflictTab from './ConflictTab.svelte';
  import StashTab from './StashTab.svelte';
  interface Props {
    checkoutId: string;
    /** The active diff; absent when only tool tabs are open. */
    commitId?: string;
    file?: string;
    /** The active tool tab, shown instead of the diff. */
    tool?: ToolTabEntry | null;
    oncommit?: (id: string) => void;
    parent?: string;
    oldPath?: string;
    base?: string;
    labels?: [string, string];
    onclose: () => void;
    oninspect: (target: LineInspectionTarget) => void;
    onlocationchange?: (entry: CommitDiffEntry, reviewFile: DiffReviewFile | null) => void;
    onback?: () => void;
    onforward?: () => void;
    canBack?: boolean;
    canForward?: boolean;
  }
  let { checkoutId, commitId = '', file = '', tool = null, oncommit, parent, oldPath, base, labels, onclose, oninspect, onlocationchange,
    onback, onforward, canBack = false, canForward = false }: Props = $props();
  let patch = $state('');
  let error = $state('');
  let loading = $state(true);
  let before = $state<string>();
  let overlay: HTMLDivElement;
  let tabList: HTMLDivElement;
  const uid = $props.id();
  const activeKey = $derived(diffTabKey({ id: commitId, file, parent, oldPath, base }));
  const tabs = $derived(getDiffTabs(checkoutId));
  const tools = $derived(toolTabs.tabs(checkoutId));
  const strip = $derived([
    ...tabs.map(tab => ({ key: tab.key, diff: tab, tool: null })),
    ...tools.map(entry => ({ key: entry.key, diff: null, tool: entry })),
  ]);
  const selected = $derived(tool ? strip.findIndex(item => item.key === tool.key) : commitId ? tabs.findIndex(tab => tab.key === activeKey) : -1);
  const activeTab = $derived(tabs[selected]);
  const review = $derived(getDiffReview(checkoutId));
  const displayedFile = $derived(review.filesByTab[activeKey]?.path ?? file);
  const displayedOldPath = $derived(review.filesByTab[activeKey] ? review.filesByTab[activeKey].oldPath : oldPath);
  const comparison = $derived(JSON.stringify([commitId, parent || base || '']));
  const filesKey = $derived(JSON.stringify([checkoutId, comparison]));
  const reviewed = $derived(review.reviewedByCommit[comparison] ?? []);
  const readingKey = $derived(JSON.stringify([checkoutId, activeKey, displayedFile, displayedOldPath]));
  let navigatorOpen = $state(false);
  // A comparison spans many files, so its tab opens with the file list showing.
  $effect.pre(() => { if (base) navigatorOpen = true; });
  let files = $state<ChangedFile[]>([]);
  let filesError = $state('');
  let filesLoading = $state(false);
  let retry = $state(0);
  const loadedFiles = new Map<string, ChangedFile[]>();
  let pendingStep: { key: string; tab: string; step: number } | undefined;
  let fileList = $state<HTMLUListElement>();
  const fileIndex = $derived(files.findIndex(entry => entry.path === displayedFile));
  const reviewedCount = $derived(files.filter(entry => reviewed.includes(entry.path)).length);
  const isReviewed = $derived(reviewed.includes(displayedFile));

  $effect(() => {
    fileIndex;
    fileList?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' });
  });

  $effect(() => {
    if (!navigatorOpen || !commitId || tool) return;
    const client = new BranchworkClient(checkoutId);
    const id = commitId;
    const selectedParent = parent;
    const selectedBase = base;
    const key = filesKey;
    retry;
    const cached = loadedFiles.get(key);
    if (cached) {
      files = cached;
      filesError = '';
      filesLoading = false;
      return;
    }
    let disposed = false;
    let cancel: (() => void) | undefined;
    files = [];
    filesError = '';
    filesLoading = true;
    async function loadFiles() {
      const entries: ChangedFile[] = [];
      for (let page = 0; !disposed; page++) {
        const job = client.readCommitFiles(id, { filePage: page, parent: selectedParent, base: selectedBase });
        cancel = job.cancel;
        const response = await job.run;
        if (!response.ok) throw new Error(await response.text());
        const result = await response.json() as PagedFilesResponse;
        if (!Array.isArray(result.files) || !Number.isSafeInteger(result.pages)) throw new Error('Changed files could not be loaded.');
        entries.push(...result.files);
        if (page + 1 >= result.pages) break;
      }
      if (!disposed) {
        loadedFiles.set(key, entries);
        files = entries;
        if (pendingStep?.key === key) {
          const { step, tab } = pendingStep;
          pendingStep = undefined;
          if (tab === activeKey) stepFile(entries, step);
        }
      }
    }
    void loadFiles().catch(cause => {
      if (!disposed) filesError = cause instanceof Error ? cause.message : String(cause);
    }).finally(() => {
      cancel = undefined;
      if (!disposed) filesLoading = false;
    });
    return () => { disposed = true; cancel?.(); };
  });

  function stepFile(entries: ChangedFile[], step: number) {
    const index = entries.findIndex(entry => entry.path === displayedFile);
    if (index !== -1) navigateFile(index + step, entries);
  }

  function handleFileShortcut(step: number) {
    const entries = loadedFiles.get(filesKey);
    if (entries) stepFile(entries, step);
    else {
      pendingStep = { key: filesKey, tab: activeKey, step };
      if (filesError) retry++;
      navigatorOpen = true;
    }
  }

  function navigateFile(index: number, entries = files) {
    const entry = entries[index];
    if (!entry || entry.path === displayedFile) return;
    const comparisonEntry = activeTab?.entry ?? { id: commitId, file, parent, oldPath, base, labels };
    const reviewFile = entry.path === file && entry.oldPath === oldPath ? null : { path: entry.path, oldPath: entry.oldPath };
    rememberReviewFile(checkoutId, activeKey, reviewFile);
    onlocationchange?.(comparisonEntry, reviewFile);
  }

  function closeAround(key: string, scope: 'others' | 'right') {
    const previousKey = activeKey;
    notifyTabChange(closeDiffTabsAround(checkoutId, key, scope), previousKey);
    void focusActiveTab();
  }

  $effect(() => {
    checkoutId;
    overlay?.querySelector<HTMLButtonElement>('button[aria-label="Close diff"], button[aria-label="Close editor"]')?.focus();
  });

  $effect(() => {
    if (selected >= 0) {
      tabList?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  });

  async function focusActiveTab() {
    await tick();
    tabList?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  }

  function notifyTabChange(entry: CommitDiffEntry | null, previousKey: string) {
    if (entry && diffTabKey(entry) !== previousKey) onlocationchange?.(entry, getDiffReviewFile(checkoutId, entry));
  }

  function selectTab(index: number) {
    const item = strip[index];
    if (item.tool) {
      toolTabs.activate(checkoutId, item.key);
      void focusActiveTab();
      return;
    }
    const entry = item.diff.entry;
    const previousKey = tool ? '' : activeKey;
    toolTabs.activate(checkoutId, null);
    openDiffTab(checkoutId, entry);
    notifyTabChange(entry, previousKey);
    void focusActiveTab();
  }

  function closeTab(key: string) {
    if (tools.some(entry => entry.key === key)) {
      // Closing the last tool tab returns to the diff, or closes the editor when there is none.
      if (!toolTabs.close(checkoutId, key) && !commitId) onclose();
      else void focusActiveTab();
      return;
    }
    const previousKey = activeKey;
    const entry = closeDiffTab(checkoutId, key);
    if (entry) {
      if (!tool) notifyTabChange(entry, previousKey);
      void focusActiveTab();
    } else if (tool) {
      void focusActiveTab();
    } else if (tools.length) {
      toolTabs.activate(checkoutId, tools.at(-1)!.key);
      void focusActiveTab();
    } else onclose();
  }

  function pinTab(tab = activeTab) {
    if (!tab || tab.pinned) return;
    const previousKey = activeKey;
    openDiffTab(checkoutId, tab.entry, true);
    notifyTabChange(tab.entry, previousKey);
    void focusActiveTab();
  }

  function handleTabKey(event: KeyboardEvent, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    switch (event.key) {
      case 'ArrowLeft': selectTab((index + strip.length - 1) % strip.length); break;
      case 'ArrowRight': selectTab((index + 1) % strip.length); break;
      case 'Home': selectTab(0); break;
      case 'End': selectTab(strip.length - 1); break;
      case 'Delete': closeTab(strip[index].key); break;
      default: return;
    }
    event.preventDefault();
  }

  $effect(() => {
    if (!commitId || tool) return;
    const controller = new AbortController();
    patch = '';
    error = '';
    loading = true;
    const client = new BranchworkClient(checkoutId);
    before = parent ?? base;
    if (!before) {
      void client.getCommitParents(commitId, false, controller.signal)
        .then(value => { if (!controller.signal.aborted) before = value.parents[0]; })
        .catch(() => {});
    }
    void client.getCommitDiff(commitId, displayedFile, { parent, base, oldPath: displayedOldPath }, controller.signal)
      .then(value => { if (!controller.signal.aborted) patch = value; })
      .catch(cause => { if (!controller.signal.aborted) error = cause instanceof Error ? cause.message : String(cause); })
      .finally(() => { if (!controller.signal.aborted) loading = false; });
    return () => controller.abort();
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the pin shortcut applies throughout the editor) -->
<div class="diff-overlay" role="group" aria-label="Commit diff editor" bind:this={overlay} onkeydown={(event) => {
  if (event.defaultPrevented || event.isComposing || event.altKey) return;
  if (event.key === 'F8' && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    handleFileShortcut(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.shiftKey) return;
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && activeTab && !activeTab.pinned) {
    event.preventDefault();
    pinTab();
  }
}}>
  <div class="diff-tab-strip">
    {#if onback || onforward}
      <div class="diff-history-nav" role="group" aria-label="Navigation history">
        {#if onback}<button type="button" class="icon-button sm" aria-label="Back" title="Back (Alt+Left)" aria-keyshortcuts="Alt+ArrowLeft" disabled={!canBack} onclick={onback}><ArrowLeft size={16} /></button>{/if}
        {#if onforward}<button type="button" class="icon-button sm" aria-label="Forward" title="Forward (Alt+Right)" aria-keyshortcuts="Alt+ArrowRight" disabled={!canForward} onclick={onforward}><ArrowRight size={16} /></button>{/if}
      </div>
    {/if}
    <div class="diff-tab-list" role="tablist" aria-label="Commit diffs" bind:this={tabList}>
      {#each strip as item, index (item.key)}
        {#if item.diff}
        {@const tab = item.diff}
        {@const tabFile = review.filesByTab[tab.key]?.path ?? tab.entry.file}
        {@const name = tab.entry.labels ? `${tabFile} · ${tab.entry.labels[0]} → ${tab.entry.labels[1]}`
          : `${tabFile} at ${tab.entry.id.slice(0, 7)}${tab.entry.parent ? ` against ${tab.entry.parent.slice(0, 7)}` : ''}`}
        <ActionContextMenu label={name} items={[
          { label: 'Pin tab', disabled: tab.pinned, action: () => pinTab(tab) },
          { label: 'Close tab', action: () => closeTab(tab.key) },
          { label: 'Close other tabs', disabled: tabs.length < 2, action: () => closeAround(tab.key, 'others') },
          { label: 'Close tabs to the right', disabled: index >= tabs.length - 1, action: () => closeAround(tab.key, 'right') },
        ]}>
          <div class="diff-tab" class:current={index === selected} role="presentation">
            <button type="button" id={`${uid}-tab-${index}`} role="tab" aria-controls={`${uid}-panel`}
              aria-selected={index === selected} tabindex={index === selected ? 0 : -1}
              aria-label={tab.pinned ? name : `${name}, preview`} title={tab.pinned ? name : `${name} (preview)`}
              class:preview={!tab.pinned} onclick={() => selectTab(index)} onkeydown={(event) => handleTabKey(event, index)}
              onmousedown={(event) => { if (event.button === 1) event.preventDefault(); }}
              onauxclick={(event) => { if (event.button === 1) { event.preventDefault(); closeTab(tab.key); } }}>
              {#if tab.pinned}<Pin size={12} aria-hidden="true" />{/if}
              <span>{tabFile.slice(tabFile.lastIndexOf('/') + 1)}</span>
              <code>{tab.entry.labels ? `${tab.entry.labels[0]}…${tab.entry.labels[1]}` : tab.entry.id.slice(0, 7)}</code>
            </button>
            <button type="button" class="close-tab" tabindex={index === selected ? 0 : -1}
              aria-label={`Close ${name}`} title={`Close ${name}`} onclick={() => closeTab(tab.key)}><X size={13} /></button>
          </div>
        </ActionContextMenu>
        {:else if item.tool}
        {@const name = toolTabTitle(item.tool)}
        <ActionContextMenu label={name} items={[{ label: 'Close tab', action: () => closeTab(item.key) }]}>
          <div class="diff-tab" class:current={index === selected} role="presentation">
            <button type="button" id={`${uid}-tab-${index}`} role="tab" aria-controls={`${uid}-panel`}
              aria-selected={index === selected} tabindex={index === selected ? 0 : -1} aria-label={name} title={name}
              onclick={() => selectTab(index)} onkeydown={(event) => handleTabKey(event, index)}
              onmousedown={(event) => { if (event.button === 1) event.preventDefault(); }}
              onauxclick={(event) => { if (event.button === 1) { event.preventDefault(); closeTab(item.key); } }}>
              <span>{name}</span>
            </button>
            <button type="button" class="close-tab" tabindex={index === selected ? 0 : -1}
              aria-label={`Close ${name}`} title={`Close ${name}`} onclick={() => closeTab(item.key)}><X size={13} /></button>
          </div>
        </ActionContextMenu>
        {/if}
      {/each}
    </div>
    {#if tool}<div class="strip-tools"><IconButton label="Close editor" size="sm" onclick={onclose}><X size={15} /></IconButton></div>{/if}
  </div>
  <div class="diff-tab-panel" id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${selected}`}>
    <!-- Tool tabs stay mounted while the editor is open, so switching tabs keeps a conflict draft or a tree position. -->
    {#each tools as entry (entry.key)}
      <div class="tool-panel" hidden={entry.key !== tool?.key}>
        {#key entry.kind === 'stash' ? `stash:${entry.id ?? ''}` : entry.key}
          {#if entry.kind === 'tree'}<RevisionTreeTab {checkoutId} initialRef={entry.ref} {oninspect} />
          {:else if entry.kind === 'lines'}<LineInspectionTab {checkoutId} target={entry.target} oncommit={(id) => oncommit?.(id)} />
          {:else if entry.kind === 'conflict'}<ConflictTab {checkoutId} file={entry.file} onclose={() => closeTab(entry.key)} />
          {:else}<StashTab initial={entry.id} />{/if}
        {/key}
      </div>
    {/each}
    {#if !tool}
    {#if navigatorOpen}
      <aside class="review-files" aria-label="Changed files" id={`${uid}-review-files`}>
        <header>
          <strong>Changed files</strong>
          {#if files.length}<span aria-live="polite">{reviewedCount} of {files.length} reviewed</span>{/if}
        </header>
        <div class="review-controls" role="group" aria-label="Review files">
          <button class="icon-button sm" aria-label="Previous file" title="Previous file (Shift+F8)" aria-keyshortcuts="Shift+F8" disabled={fileIndex <= 0} onclick={() => navigateFile(fileIndex - 1)}><ChevronLeft size={16} /></button>
          <button class="icon-button sm" aria-label="Next file" title="Next file (F8)" aria-keyshortcuts="F8" disabled={fileIndex < 0 || fileIndex >= files.length - 1} onclick={() => navigateFile(fileIndex + 1)}><ChevronRight size={16} /></button>
          <button type="button" class="review-toggle" disabled={fileIndex < 0 || loading || !!error} onclick={() => toggleReviewedFile(checkoutId, comparison, displayedFile)}>{isReviewed ? 'Mark unreviewed' : 'Mark reviewed'}</button>
        </div>
        {#if filesLoading}<p role="status">Loading files…</p>
        {:else if filesError}<p role="alert">{filesError}</p><button type="button" class="review-toggle" onclick={() => retry++}>Retry</button>
        {:else if !files.length}<p>No changed files</p>
        {:else}
          <ul bind:this={fileList}>
            {#each files as entry, index (entry.path)}
              <li><button type="button" aria-current={index === fileIndex ? 'true' : undefined} title={entry.oldPath ? `${entry.oldPath} → ${entry.path}` : entry.path} onclick={() => navigateFile(index)}>
                <span class="review-path">{entry.path}</span>
                {#if reviewed.includes(entry.path)}<span aria-label="Reviewed">✓</span>{/if}
              </button></li>
            {/each}
          </ul>
        {/if}
      </aside>
    {/if}
    <DiffViewer {patch} file={displayedFile} {error} {loading} {readingKey} readonly inspectBefore={Boolean(before)}
      beforeLabel={labels?.[0] ?? (before ? before.slice(0, 7) : 'Before')} afterLabel={labels?.[1] ?? commitId.slice(0, 7)}
      oninspect={(side, start, end) => {
        const ref = side === 'before' ? before : commitId;
        if (ref) oninspect({ ref, path: side === 'before' ? displayedOldPath ?? displayedFile : displayedFile, start, end });
      }}>
      {#snippet toolbarTail()}
        <button type="button" class="icon-button md" aria-label={navigatorOpen ? 'Hide changed files' : 'Show changed files'}
          title={navigatorOpen ? 'Hide changed files for full-width diff' : 'Show changed files'}
          aria-expanded={navigatorOpen} aria-controls={navigatorOpen ? `${uid}-review-files` : undefined} onclick={() => { navigatorOpen = !navigatorOpen; pendingStep = undefined; }}><List size={16} /></button>
        {#if activeTab && !activeTab.pinned}
          <button type="button" class="icon-button md" aria-label="Pin diff tab" title="Pin diff tab (Ctrl+Enter / ⌘Enter)"
            aria-keyshortcuts="Control+Enter Meta+Enter" onclick={() => pinTab()}><Pin size={16} /></button>
        {/if}
        <IconButton label="Close diff" onclick={onclose}><X size={16} /></IconButton>
      {/snippet}
    </DiffViewer>
    {/if}
  </div>
</div>

<style>
  .diff-overlay {
    position: fixed;
    inset: 0;
    z-index: var(--z-overlay);
    display: flex;
    flex-direction: column;
    background: var(--color-bg);
  }
  .diff-tab-strip { display: flex; flex: none; background: var(--color-side); border-bottom: 1px solid var(--color-line); }
  .diff-history-nav { display: flex; flex: none; align-items: center; padding-inline: 4px; border-right: 1px solid var(--color-line); }
  .diff-tab-list { display: flex; flex: 1; min-width: 0; overflow-x: auto; }
  .diff-tab {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    max-width: min(36ch, 85vw);
    border-right: 1px solid var(--color-line);
    color: var(--color-muted);
  }
  .diff-tab.current {
    box-shadow: inset 0 -2px var(--color-accent);
    color: var(--color-text);
    background: var(--color-panel);
  }
  .diff-tab [role='tab'] {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    min-height: 30px;
    padding: 0 7px;
  }
  .diff-tab [role='tab'] :global(svg) { flex: none; }
  .diff-tab [role='tab'] span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .diff-tab [role='tab'] code { color: var(--color-muted); font-size: 11px; }
  .diff-tab .preview { font-style: italic; }
  .close-tab { display: grid; flex: none; place-items: center; width: 23px; height: 23px; margin-right: 4px; border-radius: 3px; }
  .close-tab:hover, .diff-tab:not(.current):hover { background: var(--color-raised); }
  .diff-tab-panel { display: flex; flex: 1; min-width: 0; min-height: 0; }
  .tool-panel[hidden] { display: none; }
  .tool-panel { display: flex; flex: 1; min-width: 0; min-height: 0; overflow: auto; }
  .strip-tools { display: flex; flex: none; align-items: center; padding-inline: 4px; border-left: 1px solid var(--color-line); }
  .review-files { display: flex; flex-direction: column; flex: 0 0 min(30%, 300px); min-width: 0; background: var(--color-panel); border-right: 1px solid var(--color-line); font-size: 13px; }
  .review-files header, .review-controls { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; padding: 4px 8px; border-bottom: 1px solid var(--color-line); }
  .review-files header span, .review-files p { color: var(--color-muted); }
  .review-files p { margin: 8px; }
  .review-files ul { margin: 0; padding: 0; overflow: auto; list-style: none; }
  .review-files li button { display: flex; width: 100%; gap: 6px; padding: 4px 8px; text-align: left; }
  .review-files li button:hover, .review-files li button[aria-current='true'], .review-toggle:hover:enabled { background: var(--color-selection); }
  .review-path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .review-toggle { padding: 4px; border-radius: 3px; }
  @media (max-width: 700px) {
    .diff-tab-panel { flex-direction: column; }
    .review-files { flex: 0 1 auto; max-height: 35%; border-right: 0; border-bottom: 1px solid var(--color-line); }
  }
</style>
