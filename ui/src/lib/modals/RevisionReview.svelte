<script lang="ts">
  import type { ReviewPosition, ToolPosition } from '../stores/toolTabs.svelte';
  import { onDestroy, tick, untrack } from 'svelte';
  import { ChevronLeft, ChevronRight } from '@lucide/svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Button from '../components/ui/Button.svelte';
  import FileStatusBadge from '../components/ui/FileStatusBadge.svelte';
  import { BranchworkClient } from '../api/client';
  import DiffViewer from '../views/diff/DiffViewer.svelte';
  import type { ChangedFile, CompareCommitPage, CompareSummary, PagedFilesResponse } from '../types/git';

  type Side = 'left' | 'right';
  type Commit = CompareCommitPage['rows'][number];
  type FileReview = PagedFilesResponse & { base?: string; to?: string };
  type FilesOnly = { kind: 'commit'; parent?: string } | { kind: 'working'; active: boolean };
  let { position, checkout, local, other, localLabel, otherLabel, preferredSide, counts, replaceOther = false,
    localCommitsLabel = 'Outgoing commits', otherCommitsLabel = 'Incoming commits', filesOnly, standalone = false }: {
    position?: ToolPosition; checkout: string; local: string; other: string; localLabel: string; otherLabel: string;
    preferredSide: Side; counts?: { ahead: number; behind: number } | null; replaceOther?: boolean; localCommitsLabel?: string;
    otherCommitsLabel?: string; filesOnly?: FilesOnly; standalone?: boolean;
  } = $props();
  // A preview belongs to one direction of this exact review. The operation
  // and its full set of commits remain owned by the calling dialog.
  const scope = $derived(JSON.stringify([checkout, local, other, localLabel, otherLabel, preferredSide,
    counts?.ahead, counts?.behind, replaceOther, filesOnly?.kind, filesOnly?.kind === 'commit' && filesOnly.parent]));
  function initialPosition(): ReviewPosition {
    return { scope, direction: preferredSide, left: { offsets: [0], filePage: 0 }, right: { offsets: [0], filePage: 0 } };
  }
  let review = $state<ReviewPosition>(untrack(() => position?.review?.scope === scope ? position.review : initialPosition()));
  $effect.pre(() => {
    if (scope !== review.scope) {
      nextFocus = undefined;
      review = initialPosition();
    }
  });
  onDestroy(() => {
    if (position) position.review = review;
  });
  const working = $derived(filesOnly?.kind === 'working');
  let refresh = $state(0);
  let viewer = $state<ReturnType<typeof DiffViewer>>();
  let rows = $state<HTMLDivElement>();
  let commitRows = $state<HTMLDivElement>();
  let nextFocus: { list: 'files' | 'commits'; last: boolean; select?: boolean; opener: Element | null } | undefined;

  function keepSelectionVisible(list: HTMLElement) {
    if (typeof ResizeObserver === 'undefined') return;
    let height = list.clientHeight;
    const observer = new ResizeObserver(() => {
      const previous = height;
      height = list.clientHeight;
      if (height >= previous || !height) return;
      const selected = list.querySelector('[aria-pressed=true]');
      if (!selected) return;
      // Only follow a previously visible row. Leave the surrounding dialog and any deliberate scroll alone.
      const bottom = selected.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
      if (bottom <= previous + 1 && bottom > height) list.scrollTop += bottom - height;
    });
    observer.observe(list);
    return { destroy: () => observer.disconnect() };
  }

  async function focusPage(list: 'files' | 'commits') {
    const move = nextFocus?.list === list ? nextFocus : undefined;
    if (move) nextFocus = undefined;
    const owner = place;
    await tick();
    if (place !== owner) return;
    const group = list === 'files' ? rows : commitRows;
    if (!move) {
      group?.querySelector('[aria-pressed=true]')?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (document.activeElement !== document.body && document.activeElement !== move.opener) return;
    const entry = group?.querySelector<HTMLButtonElement>(move.last ? 'button:last-of-type' : 'button');
    entry?.focus();
    if (move.select) entry?.click();
  }

  const direction = $derived(review.direction);
  const place = $derived(review[direction]);
  const commitsLabel = $derived(direction === 'left' ? localCommitsLabel : otherCommitsLabel);
  const source = $derived(direction === 'left' ? local : other);
  const destination = $derived(direction === 'left' ? other : local);
  const sourceLabel = $derived(direction === 'left' ? localLabel : otherLabel);
  const destinationLabel = $derived(direction === 'left' ? otherLabel : localLabel);
  const tipComparison = $derived(direction === 'left' && replaceOther);
  let totals = $state<{ ahead: number; behind: number }>();
  const knownCounts = $derived(counts ?? totals);
  const commitCount = $derived(direction === 'left' ? knownCounts?.ahead : knownCounts?.behind);

  const offsets = $derived(place.offsets);
  let commitPage = $state<CompareCommitPage>();
  let commitsLoading = $state(true);
  let commitsError = $state('');
  const commit = $derived(filesOnly?.kind === 'commit'
    ? { id: other, subject: otherLabel } : place.commit);
  const tabbableCommit = $derived(commitPage?.rows.find(row => row.id === commit?.id)?.id ?? commitPage?.rows[0]?.id);
  let parents = $state<string[]>();
  const parent = $derived(filesOnly?.kind === 'commit' ? filesOnly.parent : place.parent);
  const filePage = $derived(place.filePage);
  let fileReview = $state<FileReview>();
  let filesLoading = $state(true);
  let filesError = $state('');
  let file = $state<ChangedFile>();
  let patch = $state('');
  let patchError = $state('');
  let patchLoading = $state(false);

  let lines = $state<{ added: number; removed: number }>();
  $effect(() => {
    const from = commit ? firstParent : fileReview?.base;
    const to = commit?.id ?? fileReview?.to;
    lines = undefined;
    if (!from || !to) return;
    let stale = false;
    void new BranchworkClient(checkout).compare({ from, to, mode: 'stats' }).then(result => {
      if (!stale && typeof result.added === 'number' && typeof result.removed === 'number') {
        lines = { added: result.added, removed: result.removed };
      }
    }).catch(() => { /* Optional statistics never block file review. */ });
    return () => { stale = true; };
  });

  const short = (oid: string) => oid.slice(0, 12);
  const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
  const firstParent = $derived(parent ?? parents?.[0]);
  const revision = (label: string, id: string) => label === short(id) ? label : `${label} · ${short(id)}`;
  const beforeLabel = $derived(working ? short(other) : commit ? (firstParent ? short(firstParent) : parents || filesOnly ? 'Empty tree' : 'First parent')
    : tipComparison || fileReview?.base === destination ? revision(destinationLabel, destination)
    : `Merge base · ${short(fileReview?.base ?? '')}`);
  const afterLabel = $derived(working ? 'Working tree' : commit ? short(commit.id) : revision(sourceLabel, source));

  $effect(() => {
    if (counts || filesOnly) return;
    const controller = new AbortController();
    totals = undefined;
    void new BranchworkClient(checkout).inspect<CompareSummary>({
      op: 'unique', mode: 'summary', from: local, ref: other
    }, controller.signal).then(value => {
      if (!controller.signal.aborted) totals = { ahead: value.leftCount, behind: value.rightCount };
    }).catch(() => {});
    return () => controller.abort();
  });

  $effect(() => {
    if (filesOnly) return;
    const controller = new AbortController();
    commitPage = undefined;
    commitsLoading = true;
    commitsError = '';
    void new BranchworkClient(checkout).inspect<CompareCommitPage>({
      op: 'unique', mode: 'commits', from: local, ref: other, side: direction, offset: offsets.at(-1)
    }, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(value.rows)) throw new Error('Commit history is unavailable.');
      commitPage = value;
    }).catch(cause => {
      if (!controller.signal.aborted) commitsError = message(cause);
    }).finally(() => {
      if (controller.signal.aborted) return;
      commitsLoading = false;
      void focusPage('commits');
    });
    return () => controller.abort();
  });

  $effect(() => {
    const id = commit?.id;
    parents = undefined;
    if (!id || filesOnly) return;
    const controller = new AbortController();
    void new BranchworkClient(checkout).getCommitParents(id, false, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      parents = value.parents;
    }).catch(() => {});
    return () => controller.abort();
  });

  $effect(() => {
    const client = new BranchworkClient(checkout);
    const id = commit?.id;
    const page = filePage;
    if (filesOnly?.kind === 'working' && !filesOnly.active) return;
    const controller = new AbortController();
    refresh;
    const owner = place;
    const previous = untrack(() => owner.path);
    const request = working
      ? client.inspect<{ files: ChangedFile[] }>({ op: 'working', mode: 'files', ref: other }, controller.signal)
        .then(({ files }) => ({ files, total: files.length, page: 0, pages: 1 } as FileReview))
      : id
        ? client.getCommitFiles(id, { parent, filePage: page })
        : client.compare({ from: destination, to: source, mode: 'files', base: tipComparison ? 'tip' : 'merge-base', filePage: page }) as unknown as Promise<FileReview>;
    filesLoading = true;
    filesError = '';
    fileReview = undefined;
    file = undefined;
    void request.then(value => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(value.files)) throw new Error('Changed files are unavailable.');
      fileReview = value;
      selectFile(nextFocus?.list === 'files' && nextFocus.last ? value.files.at(-1)
        : value.files.find(item => item.path === previous) ?? value.files[0]);
    }).catch(cause => {
      if (!controller.signal.aborted) filesError = message(cause);
    }).finally(() => {
      if (controller.signal.aborted) return;
      filesLoading = false;
      void focusPage('files');
    });
    return () => controller.abort();
  });

  $effect(() => {
    const selection = file;
    const files = fileReview;
    patch = patchError = '';
    patchLoading = false;
    if (!selection || !files) return;
    const client = new BranchworkClient(checkout);
    const controller = new AbortController();
    const request = working
      ? client.workingFile(other, selection.path, controller.signal)
      : commit
        ? client.getCommitDiff(commit.id, selection.path, { parent, oldPath: selection.oldPath }, controller.signal)
        : client.compareFile({ from: files.base, to: files.to, file: selection.path, oldPath: selection.oldPath }, controller.signal);
    patchLoading = true;
    void request.then(value => {
      if (controller.signal.aborted) return;
      if (working && !value) patchError = 'This file no longer differs. Refresh the comparison.';
      else patch = value;
    }).catch(cause => {
      if (!controller.signal.aborted) patchError = message(cause);
    }).finally(() => {
      if (!controller.signal.aborted) patchLoading = false;
    });
    return () => controller.abort();
  });

  function showDirection(next: Side) {
    if (next === direction) return;
    nextFocus = undefined;
    review.direction = next;
  }

  function showCommit(next?: Commit) {
    if (place.commit?.id === next?.id) return;
    place.commit = next;
    showParent();
  }

  function showParent(parent?: string) {
    if (nextFocus?.list === 'files') nextFocus = undefined;
    place.parent = parent;
    place.filePage = 0;
    place.path = undefined;
  }

  function selectFile(selection?: ChangedFile) {
    file = selection;
    place.path = selection?.path;
  }

  function pageCommits(step: number, select = false) {
    if (commitsLoading) return;
    if (step < 0 && offsets.length > 1) place.offsets = offsets.slice(0, -1);
    else if (step > 0 && commitPage?.nextOffset != null) place.offsets = [...offsets, commitPage.nextOffset];
    else return;
    nextFocus = { list: 'commits', select, last: step < 0, opener: document.activeElement };
    showCommit();
  }

  function pageFiles(step: number) {
    if (filesLoading || filePage + step < 0 || filePage + step >= (fileReview?.pages ?? 0)) return;
    nextFocus = { list: 'files', last: step < 0, opener: document.activeElement };
    place.path = undefined;
    place.filePage += step;
  }

  export function handleShortcuts(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.isComposing) return;
    viewer?.handleShortcuts(event);
    if (event.defaultPrevented || event.key !== 'F8' || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const selected = rows?.querySelector('button[aria-pressed=true]');
    const target = event.shiftKey ? selected?.previousElementSibling : selected?.nextElementSibling;
    if (target instanceof HTMLButtonElement) {
      target.focus();
      target.click();
    } else pageFiles(event.shiftKey ? -1 : 1);
  }

  function navigateRows(event: KeyboardEvent & { currentTarget: HTMLButtonElement }, horizontal = false) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    const row = event.currentTarget;
    const target = event.key === (horizontal ? 'ArrowRight' : 'ArrowDown') ? row.nextElementSibling
      : event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp') ? row.previousElementSibling
      : event.key === 'Home' ? row.parentElement?.firstElementChild
      : event.key === 'End' ? row.parentElement?.lastElementChild
      : null;
    if (target instanceof HTMLButtonElement) {
      event.preventDefault();
      target.focus();
      target.click();
    } else if (!horizontal && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (row.parentElement === rows) pageFiles(step);
      else pageCommits(step, true);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (keyboard navigation throughout the review) -->
<section class="review" class:standalone class:single={!!filesOnly} aria-label="Revision review" onkeydown={handleShortcuts}>
  {#if working}
    <div class="working-header">
      <strong title={otherLabel}>{revision(otherLabel, other)} → Working tree</strong>
      <span>Tracked files</span>
      <Button size="sm" onclick={() => refresh++}>Refresh comparison</Button>
    </div>
  {:else if !filesOnly}
  <div class="segmented controls" role="group" aria-label="Commit direction">
    <button type="button" class:active={direction === 'left'} aria-pressed={direction === 'left'} onkeydown={(event) => navigateRows(event, true)} onclick={() => showDirection('left')}>{localCommitsLabel}{knownCounts ? ` (${knownCounts.ahead})` : ''}</button>
    <button type="button" class:active={direction === 'right'} aria-pressed={direction === 'right'} onkeydown={(event) => navigateRows(event, true)} onclick={() => showDirection('right')}>{otherCommitsLabel}{knownCounts ? ` (${knownCounts.behind})` : ''}</button>
  </div>
  {/if}
  <div class="review-panes">
    <div class="lists">
      {#if !filesOnly}
      <section class="commits" aria-label={commitsLabel}>
        <div class="list-header">
          <strong>{commitsLabel}</strong>
          {#if offsets.length > 1 || commitPage?.nextOffset != null}
            <div class="paging" role="group" aria-label="Commit pages">
              <IconButton size="sm" label="Previous commits" disabled={commitsLoading || offsets.length <= 1} onclick={() => pageCommits(-1)}><ChevronLeft size={15} /></IconButton>
              <span aria-live="polite">Page {offsets.length}</span>
              <IconButton size="sm" label="Next commits" disabled={commitsLoading || commitPage?.nextOffset == null} onclick={() => pageCommits(1)}><ChevronRight size={15} /></IconButton>
            </div>
          {:else}<span>{commitCount ?? ''}</span>{/if}
        </div>
        <button type="button" class="entry" aria-pressed={!commit} onclick={() => showCommit()}>
          {tipComparison ? 'Changes to the destination tip' : 'All changes since common ancestor'}
        </button>
        <div class="rows" bind:this={commitRows} use:keepSelectionVisible>
          {#if commitsLoading}
            <p role="status">Loading commits…</p>
          {:else if commitsError}
            <p role="alert">{commitsError}</p>
          {:else if commitPage}
            {#each commitPage.rows as row (row.id)}
              <button type="button" class="entry" title={row.subject} aria-pressed={row.id === commit?.id}
                tabindex={row.id === tabbableCommit ? 0 : -1}
                onclick={() => showCommit(row)} onkeydown={navigateRows}>
                <span>{row.subject || '(no subject)'}</span>
                <code title={row.id}>{row.id.slice(0, 7)}</code>
              </button>
            {:else}
              <p>No unique commits.</p>
            {/each}
          {/if}
        </div>
      </section>
      {/if}
      <section class="files" aria-label="Changed files">
        <div class="list-header">
          <strong>Changed files</strong>
          {#if lines}
            <span class="line-stats" title="Text lines added and removed"><span>+{lines.added}</span> <span>−{lines.removed}</span></span>
          {/if}
          {#if filePage > 0 || (fileReview?.pages ?? 0) > 1}
            <div class="paging" role="group" aria-label="File pages">
              <IconButton size="sm" label="Previous files" disabled={filesLoading || filePage === 0} onclick={() => pageFiles(-1)}><ChevronLeft size={15} /></IconButton>
              <span aria-live="polite">{filePage + 1}/{fileReview?.pages ?? '…'}</span>
              <IconButton size="sm" label="Next files" disabled={filesLoading || filePage + 1 >= (fileReview?.pages ?? 0)} onclick={() => pageFiles(1)}><ChevronRight size={15} /></IconButton>
            </div>
          {:else}<span>{fileReview?.total ?? ''}</span>{/if}
        </div>
        {#if commit && parents && parents.length > 1}
          <label class="parent">Compare with parent
            <select value={firstParent} onchange={(event) => showParent(event.currentTarget.value)}>
              {#each parents as id, index (id)}<option value={id}>{index + 1} · {short(id)}</option>{/each}
            </select>
          </label>
        {/if}
        <div class="rows" bind:this={rows} use:keepSelectionVisible>
          {#if filesLoading}
            <p role="status">Loading changed files…</p>
          {:else if filesError}
            <p role="alert">{filesError}</p>
          {:else if fileReview}
            {#each fileReview.files as item (item.path)}
              {@const slash = item.path.lastIndexOf('/')}
              <button type="button" class="entry" title={item.oldPath ? `${item.oldPath} → ${item.path}` : item.path}
                aria-pressed={file?.path === item.path} tabindex={file?.path === item.path ? 0 : -1}
                onclick={() => selectFile(item)} onkeydown={navigateRows}>
                <FileStatusBadge status={item.status} />
                <bdi>{item.path.slice(slash + 1)}</bdi>
                {#if slash >= 0}<span class="directory"><bdi>{item.path.slice(0, slash)}</bdi></span>{/if}
              </button>
            {:else}
              <p>{working ? 'No tracked differences.' : 'No changed files.'}</p>
            {/each}
          {/if}
        </div>
      </section>
    </div>
    <div class="preview">
      {#if file && fileReview}
        <DiffViewer bind:this={viewer} {patch} {checkout} file={file.path} readonly error={patchError} loading={patchLoading} {beforeLabel} {afterLabel}
          readingKey={JSON.stringify([checkout, working ? other : commit ? firstParent : fileReview.base, commit?.id ?? fileReview.to, file.path, file.oldPath])} />
      {/if}
    </div>
  </div>
</section>

<style>
  .review, .lists, .commits, .files { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .review { gap: 8px; }
  .standalone { flex: 1; padding: 8px; }
  .standalone .review-panes { flex: 1; }
  .working-header { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .working-header strong { flex: 1; min-width: 15ch; overflow-wrap: anywhere; }
  .working-header span { color: var(--color-muted); }
  .review .controls { max-width: 100%; flex-wrap: wrap; }
  .controls :global(button) { overflow-wrap: anywhere; white-space: normal; height: auto; min-height: 25px; }
  .parent select { max-width: 100%; }
  .controls { align-self: flex-start; }
  .line-stats { margin-left:auto; margin-right:10px; font:11px var(--font-mono) }
  .line-stats span:first-child { color:var(--color-green) }
  .line-stats span:last-child { color:var(--color-red) }
  .review-panes { display: grid; grid-template-columns: minmax(210px, 29%) minmax(0, 1fr); min-height: 310px; height: min(46dvh, 520px); border: 1px solid var(--color-line); border-radius: 4px; background: var(--color-bg); }
  .lists { border-right: 1px solid var(--color-line); }
  .commits, .files { flex: 1; }
  .commits { border-bottom: 1px solid var(--color-line); }
  .list-header { display: flex; justify-content: space-between; align-items: center; min-height: 30px; padding: 0 8px; background: var(--color-panel); border-bottom: 1px solid var(--color-line); }
  .list-header span, .rows p { color: var(--color-muted); }
  .rows { flex: 1; overflow: auto; }
  .rows p { margin: 0; padding: 6px 8px; overflow-wrap: anywhere; }
  .entry { display: flex; align-items: center; gap: 7px; min-height: 28px; width: 100%; padding: 4px 8px; text-align: left; }
  .entry:hover { background: var(--color-raised); }
  .entry[aria-pressed="true"] { background: var(--color-selection); }
  .entry:focus-visible { outline-offset: -2px; }
  .entry > :is(bdi, span) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .commits .entry code { flex: none; margin-left: auto; color: var(--color-muted); font-size: 12px; }
  /* Keep the nearest folder visible when several entries share a basename. */
  .directory { flex: 1 1 0; direction: rtl; text-align: left; font-size: 12px; color: var(--color-muted); }
  .paging { display: flex; align-items: center; flex: none; font-variant-numeric: tabular-nums; }
  .parent { padding: 4px 7px; }
  .list-header strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .line-stats { flex-shrink: 0; white-space: nowrap; }
  .preview { display: flex; min-width: 0; min-height: 0; }
  @media (min-width: 701px) and (max-height: 680px) {
    .review-panes { min-height: 250px; }
    /* The direction switch already identifies this list and its count. */
    .commits .list-header:not(:has(.paging)) { display: none; }
  }
  @media (max-width: 700px) {
    .review-panes { grid-template-columns: minmax(0, 1fr); grid-template-rows: 245px minmax(230px, 1fr); height: auto; }
    .single .review-panes { grid-template-rows: 125px minmax(230px, 1fr); }
    .lists { border-right: 0; border-bottom: 1px solid var(--color-line); }
  }
</style>
