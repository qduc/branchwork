<script lang="ts">
  import Button from '../components/ui/Button.svelte';
  import FileStatusBadge from '../components/ui/FileStatusBadge.svelte';
  import { BranchworkClient } from '../api/client';
  import DiffViewer from '../views/diff/DiffViewer.svelte';
  import type { ChangedFile, CompareCommitPage, CompareSummary, PagedFilesResponse } from '../types/git';

  type Side = 'left' | 'right';
  type Commit = CompareCommitPage['rows'][number];
  type FileReview = PagedFilesResponse & { base?: string; to?: string };
  let { checkout, local, other, localLabel, otherLabel, preferredSide, counts, replaceOther = false,
    localCommitsLabel = 'Outgoing commits' }: {
    checkout: string; local: string; other: string; localLabel: string; otherLabel: string;
    preferredSide: Side; counts?: { ahead: number; behind: number } | null; replaceOther?: boolean; localCommitsLabel?: string;
  } = $props();
  let side = $state<Side | null>(null);
  const direction = $derived(side ?? preferredSide);
  const commitsLabel = $derived(direction === 'left' ? localCommitsLabel : 'Incoming commits');
  const source = $derived(direction === 'left' ? local : other);
  const destination = $derived(direction === 'left' ? other : local);
  const sourceLabel = $derived(direction === 'left' ? localLabel : otherLabel);
  const destinationLabel = $derived(direction === 'left' ? otherLabel : localLabel);
  const tipComparison = $derived(direction === 'left' && replaceOther);
  let totals = $state<{ ahead: number; behind: number }>();
  const knownCounts = $derived(counts ?? totals);
  const commitCount = $derived(direction === 'left' ? knownCounts?.ahead : knownCounts?.behind);

  let offsets = $state([0]);
  let commitPage = $state<CompareCommitPage>();
  let commitsLoading = $state(true);
  let commitsError = $state('');
  let commit = $state<Commit>();
  const tabbableCommit = $derived(commitPage?.rows.find(row => row.id === commit?.id)?.id ?? commitPage?.rows[0]?.id);
  let parents = $state<string[]>();
  let parent = $state<string>();
  let filePage = $state(0);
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
  const beforeLabel = $derived(commit ? (firstParent ? short(firstParent) : parents ? 'Empty tree' : 'First parent')
    : tipComparison ? `${destinationLabel} · ${short(destination)}`
    : fileReview?.base === destination ? `${destinationLabel} · ${short(destination)}`
    : `Merge base · ${short(fileReview?.base ?? '')}`);
  const afterLabel = $derived(commit ? short(commit.id) : `${sourceLabel} · ${short(source)}`);

  $effect(() => {
    if (counts) return;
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
      if (!controller.signal.aborted) commitsLoading = false;
    });
    return () => controller.abort();
  });

  $effect(() => {
    const id = commit?.id;
    parents = undefined;
    parent = undefined;
    if (!id) return;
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
    const request = id
      ? client.getCommitFiles(id, { parent, filePage: page })
      : client.compare({ from: destination, to: source, mode: 'files', base: tipComparison ? 'tip' : 'merge-base', filePage: page }) as unknown as Promise<FileReview>;
    let stale = false;
    filesLoading = true;
    filesError = '';
    fileReview = undefined;
    file = undefined;
    void request.then(value => {
      if (stale) return;
      if (!Array.isArray(value.files)) throw new Error('Changed files are unavailable.');
      fileReview = value;
      file = value.files[0];
    }).catch(cause => {
      if (!stale) filesError = message(cause);
    }).finally(() => {
      if (!stale) filesLoading = false;
    });
    return () => { stale = true; };
  });

  $effect(() => {
    const selection = file;
    const review = fileReview;
    patch = patchError = '';
    patchLoading = false;
    if (!selection || !review) return;
    const client = new BranchworkClient(checkout);
    const controller = new AbortController();
    const request = commit
      ? client.getCommitDiff(commit.id, selection.path, { parent, oldPath: selection.oldPath }, controller.signal)
      : client.compareFile({ from: review.base, to: review.to, file: selection.path, oldPath: selection.oldPath });
    patchLoading = true;
    void request.then(value => {
      if (!controller.signal.aborted) patch = value;
    }).catch(cause => {
      if (!controller.signal.aborted) patchError = message(cause);
    }).finally(() => {
      if (!controller.signal.aborted) patchLoading = false;
    });
    return () => controller.abort();
  });

  function showDirection(next: Side) {
    if (next === direction) return;
    side = next;
    offsets = [0];
    showCommit();
  }

  function showCommit(next?: Commit) {
    commit = next;
    filePage = 0;
  }

  function navigateRows(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    const row = event.currentTarget;
    const target = event.key === 'ArrowDown' ? row.nextElementSibling
      : event.key === 'ArrowUp' ? row.previousElementSibling
      : event.key === 'Home' ? row.parentElement?.firstElementChild
      : event.key === 'End' ? row.parentElement?.lastElementChild
      : null;
    if (target instanceof HTMLButtonElement) {
      event.preventDefault();
      target.focus();
      target.click();
    }
  }
</script>

<section class="review" aria-label="Revision review">
  <div class="controls" role="group" aria-label="Commit direction">
    <button type="button" class="button" aria-pressed={direction === 'left'} onclick={() => showDirection('left')}>{localCommitsLabel}{knownCounts ? ` (${knownCounts.ahead})` : ''}</button>
    <button type="button" class="button" aria-pressed={direction === 'right'} onclick={() => showDirection('right')}>Incoming commits{knownCounts ? ` (${knownCounts.behind})` : ''}</button>
  </div>
  <div class="review-panes">
    <div class="lists">
      <section class="commits" aria-label={commitsLabel}>
        <div class="list-header">
          <strong>{commitsLabel}</strong>
          <span>{commitCount ?? ''}</span>
        </div>
        <button type="button" class="entry" aria-pressed={!commit} onclick={() => showCommit()}>
          {tipComparison ? 'Changes to the destination tip' : 'All changes since common ancestor'}
        </button>
        <div class="rows">
          {#if commitsLoading}
            <p role="status">Loading commits…</p>
          {:else if commitsError}
            <p role="alert">{commitsError}</p>
          {:else if commitPage}
            {#each commitPage.rows as row (row.id)}
              <button type="button" class="entry" title={row.subject} aria-pressed={row.id === commit?.id}
                tabindex={row.id === tabbableCommit ? 0 : -1}
                onclick={() => showCommit(row)} onkeydown={navigateRows}>
                <code>{short(row.id)}</code><span>{row.subject || '(no subject)'}</span>
              </button>
            {:else}
              <p>No unique commits.</p>
            {/each}
          {/if}
        </div>
        {#if offsets.length > 1 || commitPage?.nextOffset != null}
          <div class="controls paging" aria-label="Commit pages">
            <Button disabled={commitsLoading || offsets.length <= 1} onclick={() => offsets = offsets.slice(0, -1)}>Previous commits</Button>
            <Button disabled={commitsLoading || commitPage?.nextOffset == null} onclick={() => {
              if (commitPage?.nextOffset != null) offsets = [...offsets, commitPage.nextOffset];
            }}>Next commits</Button>
          </div>
        {/if}
      </section>
      <section class="files" aria-label="Changed files">
        <div class="list-header">
          <strong>Changed files</strong>
          {#if lines}
            <span class="line-stats" title="Text lines added and removed"><span>+{lines.added}</span> <span>−{lines.removed}</span></span>
          {/if}
          <span>{fileReview?.total ?? ''}</span>
        </div>
        {#if commit && parents && parents.length > 1}
          <label class="parent">Compare with parent
            <select value={firstParent} onchange={(event) => { parent = event.currentTarget.value; filePage = 0; }}>
              {#each parents as id, index (id)}<option value={id}>{index + 1} · {short(id)}</option>{/each}
            </select>
          </label>
        {/if}
        <div class="rows">
          {#if filesLoading}
            <p role="status">Loading changed files…</p>
          {:else if filesError}
            <p role="alert">{filesError}</p>
          {:else if fileReview}
            {#each fileReview.files as item (item.path)}
              <button type="button" class="entry" title={item.oldPath ? `${item.oldPath} → ${item.path}` : item.path}
                aria-pressed={file?.path === item.path} tabindex={file?.path === item.path ? 0 : -1}
                onclick={() => file = item} onkeydown={navigateRows}>
                <FileStatusBadge status={item.status} />
                <code>{item.path}</code>
              </button>
            {:else}
              <p>No changed files.</p>
            {/each}
          {/if}
        </div>
        {#if filePage > 0 || (fileReview?.pages ?? 0) > 1}
          <div class="controls paging" aria-label="File pages">
            <Button disabled={filesLoading || filePage === 0} onclick={() => filePage--}>Previous files</Button>
            <Button disabled={filesLoading || filePage + 1 >= (fileReview?.pages ?? 0)} onclick={() => filePage++}>Next files</Button>
          </div>
        {/if}
      </section>
    </div>
    <div class="preview">
      {#if file && fileReview}
        <DiffViewer {patch} file={file.path} readonly error={patchError} loading={patchLoading} {beforeLabel} {afterLabel}
          readingKey={JSON.stringify([checkout, commit ? firstParent : fileReview.base, commit?.id ?? fileReview.to, file.path, file.oldPath])} />
      {/if}
    </div>
  </div>
</section>

<style>
  .review, .lists, .commits, .files { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .review { gap: 8px; }
  .controls { display: flex; flex-wrap: wrap; gap: 6px; }
  .line-stats { margin-left:auto; margin-right:10px; font:11px var(--font-mono) }
  .line-stats span:first-child { color:var(--color-green) }
  .line-stats span:last-child { color:var(--color-red) }
  .controls > [aria-pressed] { padding:4px 8px; font-size:12px }
  .controls > [aria-pressed="true"] { background: var(--color-selection); }
  .review-panes { display: grid; grid-template-columns: minmax(210px, 29%) minmax(0, 1fr); min-height: 310px; height: min(46dvh, 520px); border: 1px solid var(--color-line); border-radius: 4px; background: var(--color-bg); }
  .lists { border-right: 1px solid var(--color-line); }
  .commits, .files { flex: 1; }
  .commits { border-bottom: 1px solid var(--color-line); }
  .list-header { display: flex; justify-content: space-between; align-items: center; min-height: 30px; padding: 0 8px; background: var(--color-panel); border-bottom: 1px solid var(--color-line); }
  .list-header span, .rows p { color: var(--color-muted); }
  .rows { flex: 1; overflow: auto; }
  .rows p { margin: 0; padding: 6px 8px; overflow-wrap: anywhere; }
  .entry { display: flex; align-items: center; gap: 7px; min-height: 28px; width: 100%; padding: 4px 8px; text-align: left; }
  .entry:hover, .entry[aria-pressed="true"] { background: var(--color-selection); }
  .entry:focus-visible { outline-offset: -2px; }
  .entry > :is(code, span) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .commits .entry code { flex-shrink: 0; color: var(--color-muted); }
  .paging, .parent { padding: 4px 7px; }
  .preview { display: flex; min-width: 0; min-height: 0; }
  @media (max-width: 700px) {
    .review-panes { grid-template-columns: minmax(0, 1fr); grid-template-rows: 225px minmax(230px, 1fr); height: auto; }
    .lists { border-right: 0; border-bottom: 1px solid var(--color-line); }
  }
</style>
