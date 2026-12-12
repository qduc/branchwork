<script lang="ts" module>
  const readingPositions = new Map<string, { header: string; body: string; offset: number }>();
</script>

<script lang="ts">
  import { ChevronDown, ChevronUp, Copy, FileCode2, ListFilter, Search, Undo2, X } from '@lucide/svelte';
  import { tick, type Snippet } from 'svelte';
  import { parsePatch } from '../../git/patch';
  import type { PatchHunk, PatchLine } from '../../git/patch';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { toasts } from '../../stores/toast.svelte';

  type Side = 'before' | 'after';
  let { patch, file = '', readonly = false, staged = false, onstage, ondiscard, onstagelines, inspectBefore = false, oninspect,
    beforeLabel, afterLabel, loading = false, error = '', toolbarTail, readingKey }: {
    patch: string;
    file?: string;
    readonly?: boolean;
    staged?: boolean;
    onstage?: (hunk: number) => Promise<void>;
    ondiscard?: (hunk: number) => void;
    onstagelines?: (hunk: number, lines: number[]) => Promise<void>;
    inspectBefore?: boolean;
    oninspect?: (side: Side, start: number, end: number) => void;
    beforeLabel?: string;
    afterLabel?: string;
    loading?: boolean;
    error?: string;
    toolbarTail?: Snippet;
    readingKey?: string;
  } = $props();

  const parsed = $derived(parsePatch(patch));
  let filtersOpen = $state(false);
  let collapseContext = $state(false);
  let hideWhitespace = $state(false);
  const visibleHunks = $derived(readonly && hideWhitespace ? parsed.hunks.filter(hunk => !isWhitespaceOnly(hunk)) : parsed.hunks);

  function isWhitespaceOnly(hunk: PatchHunk) {
    const before: string[] = [];
    const after: string[] = [];
    for (const line of hunk.unified) {
      if (line.kind === 'meta') return false;
      if (line.kind === 'context') {
        if (before.join('\n') !== after.join('\n') || before.length !== after.length) return false;
        before.length = after.length = 0;
      } else {
        const text = line.text.replace(/[ \t]/g, '');
        if (line.kind === 'del') before.push(text);
        if (line.kind === 'add') after.push(text);
      }
    }
    return before.length === after.length && before.join('\n') === after.join('\n');
  }

  function visibleLine(line: PatchLine) {
    return !readonly || !collapseContext || line.kind !== 'context' || Boolean(search && line.text.toLowerCase().includes(search));
  }
  const partialFile = $derived(
    parsed.header.some(line => /^index .* (100644|100755)$/.test(line)) &&
    !parsed.header.some(line => /^(old mode |new mode |--- \/dev\/null$|\+\+\+ \/dev\/null$)/.test(line))
  );
  let findOpen = $state(false);
  let find = $state('');
  const search = $derived(findOpen ? find.toLowerCase() : '');
  const matchCount = $derived(search ? visibleHunks.reduce((count, hunk) =>
    count + hunk.unified.filter(line => line.text.toLowerCase().includes(search)).length, 0) : 0);
  const changes = $derived.by(() => {
    const byOffset = new Map<number, number>();
    let count = 0;
    for (const hunk of visibleHunks) {
      let inChange = false;
      for (const line of hunk.unified) {
        if (line.kind === 'context') inChange = false;
        if (line.kind !== 'add' && line.kind !== 'del') continue;
        if (!inChange) count++;
        inChange = true;
        byOffset.set(line.offset, count - 1);
      }
    }
    return { byOffset, count };
  });
  let activeChange = $state(-1);
  let viewport: HTMLDivElement;
  let findInput = $state<HTMLInputElement>();
  let findButton: HTMLButtonElement;
  const oldRevision = $derived(beforeLabel ?? (readonly ? 'Before' : parsed.header.includes('--- /dev/null') ? 'Empty file' : staged ? 'HEAD' : 'Index'));
  const newRevision = $derived(afterLabel ?? (readonly ? 'After' : parsed.header.includes('+++ /dev/null') ? 'Deleted file' : staged ? 'Index' : 'Working tree'));
  let selection = $state<Record<number, number[]>>({});
  let mutating = $state(false);
  let review = $state<{ side: Side; anchor: number; end: number } | null>(null);
  const first = $derived(review && Math.min(review.anchor, review.end));
  const last = $derived(review && Math.max(review.anchor, review.end));
  const invalidRange = $derived(first !== null && last !== null && last - first >= 200);

  $effect(() => {
    const key = readingKey;
    const currentPatch = patch;
    const hunks = visibleHunks;
    const filtering = readonly && collapseContext;
    file;
    staged;
    selection = {};
    review = null;
    activeChange = -1;
    let cancelled = false;
    void tick().then(() => {
      if (cancelled || !viewport) return;
      const saved = key && currentPatch ? readingPositions.get(key) : undefined;
      const matches = saved && !filtering ? hunks.filter(hunk => hunk.header === saved.header &&
        hunk.unified.map(line => line.raw).join('') === saved.body) : [];
      const anchor = matches.length === 1 ? hunkElement(matches[0].index) : undefined;
      viewport.scrollTop = anchor && saved ? hunkTop(anchor) + saved.offset : 0;
    });
    return () => { cancelled = true; };
  });

  function hunkElement(index: number) {
    return viewport.querySelector<HTMLElement>(`[data-hunk-index="${index}"]`);
  }

  function hunkTop(element: HTMLElement) {
    return element.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
  }

  function rememberPosition() {
    if (!readingKey || !patch || (readonly && collapseContext)) return;
    const bottom = viewport.getBoundingClientRect().top;
    const hunk = visibleHunks.find(entry => {
      const element = hunkElement(entry.index);
      return element && element.getBoundingClientRect().bottom > bottom;
    });
    const anchor = hunk && hunkElement(hunk.index);
    readingPositions.delete(readingKey);
    if (!anchor || !hunk) return;
    const body = hunk.unified.map(line => line.raw).join('');
    readingPositions.set(readingKey, { header: hunk.header, body, offset: viewport.scrollTop - hunkTop(anchor) });
    if (readingPositions.size > 150) {
      const first = readingPositions.keys().next().value;
      if (first) readingPositions.delete(first);
    }
  }

  async function toggleFind(open: boolean) {
    findOpen = open;
    await tick();
    if (open) { findInput?.focus(); findInput?.select(); }
    else findButton?.focus();
  }

  function goToChange(direction: -1 | 1) {
    const next = activeChange + direction;
    if (next < 0 || next >= changes.count) return;
    activeChange = next;
    viewport.focus({ preventScroll: true });
    scrollToChange(next);
  }

  function scrollToChange(index: number) {
    const candidates = Array.from(viewport.querySelectorAll<HTMLElement>(`[data-change="${index}"]`));
    const anchor = candidates.find(element => element.getClientRects().length > 0) ?? candidates[0];
    anchor?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }

  function handleShortcuts(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && patch) {
      event.preventDefault();
      void toggleFind(true);
    } else if (event.key === 'Escape' && findOpen) {
      event.preventDefault();
      void toggleFind(false);
    } else if (event.key === 'F7' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      goToChange(event.shiftKey ? -1 : 1);
    }
  }

  async function copyHunk(hunk: PatchHunk) {
    try {
      const header = [...parsed.header, hunk.header].join('\n');
      await navigator.clipboard.writeText(header + '\n' + hunk.unified.map(line => line.raw).join(''));
      toasts.notify('Hunk copied.', 'success');
    } catch (error) { toasts.notifyError(error); }
  }

  async function mutate(action: () => Promise<void>) {
    if (mutating) return;
    mutating = true;
    try { await action(); }
    catch (error) { toasts.notifyError(error); }
    finally { mutating = false; }
  }

  function toggle(hunk: number, index: number, selected: number[]) {
    selection[hunk] = selected.includes(index) ? selected.filter(line => line !== index) : [...selected, index];
  }
  function reviewLine(side: Side, line: number, extend: boolean) {
    review = { side, anchor: extend && review?.side === side ? review.anchor : line, end: line };
  }
  function reviewKey(event: KeyboardEvent & { currentTarget: HTMLButtonElement }, side: Side, line: number) {
    if (event.shiftKey && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      reviewLine(side, line, true);
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const { currentTarget } = event;
    const layout = currentTarget.closest('.unified-lines') ? 'unified-lines' : 'split-lines';
    const buttons = Array.from(currentTarget.closest('.diff-viewer')?.querySelectorAll<HTMLButtonElement>(
      `.${layout} [data-review-side="${side}"]`) ?? []);
    const adjacent = buttons[buttons.indexOf(currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!adjacent) return;
    adjacent.focus();
    if (event.shiftKey) {
      if (review?.side !== side) reviewLine(side, line, false);
      reviewLine(side, Number(adjacent.textContent), true);
    }
  }
</script>

{#snippet lineNumber(number: number | undefined, side: Side)}
  {#if number !== undefined && readonly && oninspect && (side === 'after' || inspectBefore)}
    <button type="button" class="line-number review-line" data-review-side={side} aria-label={`${side === 'before' ? 'Before' : 'After'} line ${number}`}
      aria-pressed={review?.side === side && first !== null && last !== null && number >= first && number <= last}
      onclick={(event) => reviewLine(side, number, event.shiftKey)} onkeydown={(event) => reviewKey(event, side, number)}>{number}</button>
  {:else}<span class="line-number">{number ?? ''}</span>{/if}
{/snippet}

{#snippet lineContent(line: PatchLine, layout: 'unified' | 'before' | 'after')}
  {#if layout !== 'after'}{@render lineNumber(line.oldLine, 'before')}{/if}
  {#if layout !== 'before'}{@render lineNumber(line.newLine, 'after')}{/if}
  {#if layout === 'unified'}<span class="line-marker">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span>{/if}
  <code>{line.text}</code>
{/snippet}

{#snippet diffLine(line: PatchLine, layout: 'unified' | 'before' | 'after', hunk: number, selected: number[], selectable: boolean)}
  {@const match = search !== '' && line.text.toLowerCase().includes(search)}
  {@const index = line.bodyIndex}
  {@const change = layout === 'unified' && (line.kind === 'add' || line.kind === 'del') ? changes.byOffset.get(line.offset) : undefined}
  {#if selectable && index !== undefined && (line.kind === 'add' || line.kind === 'del')}
    <button
      type="button"
      class="diff-code {line.kind}"
      class:find-match={match}
      class:current-change={change !== undefined && change === activeChange}
      data-change={change}
      aria-pressed={selected.includes(index)}
      aria-label={`${line.kind === 'add' ? 'Added line' : 'Removed line'} ${line.newLine ?? line.oldLine}${line.text ? `, ${line.text}` : ''}`}
      disabled={mutating}
      onclick={() => toggle(hunk, index, selected)}
    >{@render lineContent(line, layout)}</button>
  {:else}
    <div class="diff-code {line.kind}" class:find-match={match} class:current-change={change !== undefined && change === activeChange} data-change={change}>
      {@render lineContent(line, layout)}
    </div>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (shortcuts apply inside the diff) -->
<section aria-label="File diff" class="diff-viewer" class:unified={preferences.diffLayout === 'unified'} class:split={preferences.diffLayout === 'split'} onkeydown={handleShortcuts}>
  <header class="diff-toolbar">
    <div class="diff-title" title={file || 'Diff'}>
      <FileCode2 size={15} aria-hidden="true" />
      <strong class="file-path">{file || 'Diff'}</strong>
    </div>
    <div class="diff-tools">
      <div class="change-navigation" role="group" aria-label="Navigate changes">
        <button type="button" class="diff-icon" aria-label="Previous change" title="Previous change (Shift+F7)" aria-keyshortcuts="Shift+F7" disabled={activeChange <= 0} onclick={() => goToChange(-1)}><ChevronUp size={16} /></button>
        <button type="button" class="diff-icon" aria-label="Next change" title="Next change (F7)" aria-keyshortcuts="F7" disabled={activeChange >= changes.count - 1} onclick={() => goToChange(1)}><ChevronDown size={16} /></button>
        {#if changes.count}<span class="change-count" aria-live="polite">{activeChange < 0 ? `${changes.count} ${changes.count === 1 ? 'change' : 'changes'}` : `${activeChange + 1} of ${changes.count}`}</span>{/if}
      </div>
      <SegmentedControl label="Diff layout" value={preferences.diffLayout} onchange={async (value) => {
        preferences.setDiffLayout(value as typeof preferences.diffLayout);
        await tick();
        if (activeChange >= 0) scrollToChange(activeChange);
      }} options={[{value:'auto',label:'Auto'},{value:'split',label:'Side by side'},{value:'unified',label:'Unified'}]} />
      <button type="button" class="diff-icon" bind:this={findButton} aria-label="Find in diff" title="Find in diff" aria-keyshortcuts="Control+F Meta+F" aria-expanded={findOpen} disabled={!patch} onclick={() => toggleFind(!findOpen)}><Search size={15} /></button>
      {#if readonly}
        <button type="button" class="diff-icon" aria-label="Diff display options" title="Diff display options" aria-expanded={filtersOpen} onclick={() => filtersOpen = !filtersOpen}><ListFilter size={15} /></button>
      {/if}
      {#if toolbarTail}<span class="toolbar-divider" aria-hidden="true"></span>{@render toolbarTail()}{/if}
    </div>
  </header>
  {#if readonly && filtersOpen}
    <div class="diff-find" role="group" aria-label="Diff display options">
      <label><input type="checkbox" bind:checked={collapseContext} /> Collapse unchanged lines</label>
      <label><input type="checkbox" bind:checked={hideWhitespace} /> Hide whitespace-only changes</label>
    </div>
  {/if}
  {#if findOpen}
    <div class="diff-find">
      <Search size={14} aria-hidden="true" />
      <input type="search" aria-label="Find in diff" placeholder="Find in diff" bind:this={findInput} bind:value={find} />
      <span aria-live="polite">{search ? `${matchCount} matching ${matchCount === 1 ? 'line' : 'lines'}` : ''}</span>
      <button type="button" class="diff-icon" aria-label="Close find" title="Close find (Escape)" onclick={() => toggleFind(false)}><X size={15} /></button>
    </div>
  {/if}
  {#if parsed.hunks.length || readonly}
    <div class="revision-bar" role="group" aria-label="Compared revisions">
      <div><span class="revision-mark before"></span><span class="revision-label">{oldRevision}</span></div>
      <div><span class="revision-mark after"></span><span class="revision-label">{newRevision}</span></div>
    </div>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable diff needs keyboard focus) -->
  <div class="patch-viewport" role="region" aria-label="Diff content" tabindex="0" bind:this={viewport} onscroll={rememberPosition}>
    {#if error}
      <p class="diff-message error" role="alert">{error}</p>
    {:else if loading}
      <p class="diff-message" role="status">Loading diff…</p>
    {:else if !patch}
      <p class="diff-message">{file ? 'No changes to display' : 'Select a changed file'}</p>
    {/if}
    {#if visibleHunks.length < parsed.hunks.length}
      <p class="filtered-hunks" role="status">{parsed.hunks.length - visibleHunks.length} whitespace-only {parsed.hunks.length - visibleHunks.length === 1 ? 'hunk' : 'hunks'} hidden
        <button type="button" onclick={() => hideWhitespace = false}>Show all</button>
      </p>
    {/if}
    {#if readonly && collapseContext && visibleHunks.some(hunk => hunk.unified.some(line => !visibleLine(line)))}
      <p class="filtered-hunks">Unchanged lines collapsed <button type="button" onclick={() => collapseContext = false}>Expand all</button></p>
    {/if}
    {#each visibleHunks as hunk (hunk.offset)}
      {@const selected = selection[hunk.index] ?? []}
      {@const selectable = !readonly && !!onstagelines && partialFile && !hunk.unified.some(line => line.kind === 'meta')}
      <section class="patch-hunk" data-hunk-index={hunk.index}>
        <header>
          <code>{hunk.header}</code>
          <div class="hunk-actions">
            <Button size="sm" variant="ghost" onclick={() => copyHunk(hunk)}>{#snippet icon()}<Copy size={12} />{/snippet}Copy</Button>
            {#if !readonly && onstage}
              <Button size="sm" disabled={mutating} onclick={() => mutate(() => onstage(hunk.index))}>{staged ? 'Unstage hunk' : 'Stage hunk'}</Button>
            {/if}
            {#if !readonly && !staged && partialFile && ondiscard}
              <Button size="sm" variant="ghost" disabled={mutating} onclick={() => ondiscard(hunk.index)}>{#snippet icon()}<Undo2 size={12} />{/snippet}Discard hunk</Button>
            {/if}
          </div>
        </header>
        <div class="unified-lines">
          {#each hunk.unified as line}
            {#if visibleLine(line)}{@render diffLine(line, 'unified', hunk.index, selected, selectable)}{/if}
          {/each}
        </div>
        <div class="split-lines">
          {#each hunk.rows as row}
            {@const change = changes.byOffset.get((row.before.kind === 'del' ? row.before : row.after).offset)}
            {#if visibleLine(row.before)}<div class="diff-pair" data-change={change} class:current-change={change !== undefined && change === activeChange}>
              {@render diffLine(row.before, 'before', hunk.index, selected, selectable)}
              {@render diffLine(row.after, 'after', hunk.index, selected, selectable)}
            </div>{/if}
          {/each}
        </div>
        {#if selectable && selected.length && onstagelines}
          <div class="line-review-tools">
            <span>{selected.length > 200 ? 'Choose up to 200 changed lines.' : `${selected.length} lines selected`}</span>
            <Button size="sm" disabled={mutating || selected.length > 200} onclick={() => mutate(() => onstagelines(hunk.index, [...selected].sort((a, b) => a - b)))}>
              {staged ? 'Unstage selected lines' : 'Stage selected lines'}
            </Button>
            <Button size="sm" variant="ghost" disabled={mutating} onclick={() => selection[hunk.index] = []}>Clear</Button>
          </div>
        {/if}
      </section>
    {/each}
    {#if parsed.header.length}
      <details class="patch-details" open={parsed.hunks.length === 0}>
        <summary>Patch details</summary>
        {#each parsed.header as line}<div class="patch-header">{line}</div>{/each}
      </details>
    {/if}
  </div>
  {#if oninspect && patch && parsed.hunks.length}
    <div class="line-review-tools">
      {#if review && first !== null && last !== null}
        <span aria-live="polite">{invalidRange ? 'Choose up to 200 lines.' : `${review.side === 'before' ? 'Before' : 'After'} ${first === last ? 'line ' + first : 'lines ' + first + '–' + last}`}</span>
        <Button size="sm" disabled={invalidRange} onclick={() => { if (review && first !== null && last !== null) oninspect(review.side, first, last); }}>Inspect lines</Button>
        <Button size="sm" variant="ghost" onclick={() => review = null}>Clear</Button>
      {:else}<span>Select a line number. Hold Shift to select a range.</span>{/if}
    </div>
  {/if}
</section>

<style>
  .diff-viewer {
    --diff-gutter: 5.75ch;
    --diff-line-height: 21px;
    --diff-gutter-bg: color-mix(in srgb, var(--color-panel) 55%, var(--color-bg));
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    container: patch / inline-size;
    color: var(--color-text);
    background: var(--color-bg);
    font-size: 13px;
  }
  .diff-toolbar, .diff-find {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 0 8px;
    border-bottom: 1px solid var(--color-line);
    background: var(--color-panel);
  }
  .diff-toolbar { height: 34px; justify-content: space-between; }
  .diff-title, .diff-tools, .change-navigation { display: flex; align-items: center; }
  .diff-title { min-width: 0; gap: 7px; color: var(--color-muted); }
  .diff-title :global(svg) { color: var(--color-accent); }
  .file-path { overflow: hidden; color: var(--color-text); font: 500 13px var(--font-sans); text-overflow: ellipsis; white-space: nowrap; }
  .diff-tools { flex: none; gap: 5px; }
  .change-count { min-width: 8ch; padding: 0 4px; color: var(--color-muted); text-align: center; white-space: nowrap; }
  .toolbar-divider { height: 16px; border-left: 1px solid var(--color-line); }
  .diff-icon { display: grid; flex: none; width: 26px; height: 26px; place-items: center; border-radius: 4px; color: var(--color-muted); }
  .diff-icon:hover:enabled, .diff-icon[aria-expanded='true'] { color: var(--color-text); background: var(--color-selection); }
  .diff-tools :global(.segmented) { padding: 0; border-radius: 4px; background: var(--color-panel); }
  .diff-tools :global(.segmented button) { height: 24px; padding: 0 6px; border-radius: 3px; font-size: 13px; }
  .diff-tools :global(.segmented button:hover) { color: var(--color-text); background: var(--color-raised); }
  .diff-tools :global(.segmented button.active:hover) { background: var(--color-selection); }
  .diff-find { color: var(--color-muted); }
  .diff-find input { width: min(50%, 280px); min-height: 25px; padding: 2px 6px; }
  .diff-find label { display: flex; gap: 5px; align-items: center; }
  .diff-find label input { width: auto; min-height: 0; }
  .filtered-hunks { margin: 8px; color: var(--color-muted); }
  .filtered-hunks button { text-decoration: underline; }
  .diff-find span { flex: 1; }
  .revision-bar {
    display: flex;
    flex: none;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-height: 30px;
    color: var(--color-muted);
    background: var(--color-panel);
    border-bottom: 1px solid var(--color-line);
  }
  .revision-bar > div { display: flex; align-items: center; gap: 7px; min-width: 0; padding: 0 10px; }
  .revision-bar > div:first-child { border-right: 1px solid var(--color-line); }
  .revision-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .revision-mark { flex: none; width: 7px; height: 7px; border-radius: 2px; }
  .revision-mark.before { background: var(--color-red); }
  .revision-mark.after { background: var(--color-green); }
  .patch-viewport { flex: 1; min-height: 0; overflow: auto; }
  .patch-viewport:focus-visible { outline: 1px solid var(--color-accent); outline-offset: -1px; }
  .diff-message { padding: 24px 12px; color: var(--color-muted); text-align: center; }
  .diff-message.error { color: var(--color-red); }
  .patch-hunk > header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 3px 8px;
    min-height: 32px;
    padding: 3px 8px 3px 10px;
    border-block: 1px solid var(--color-line);
    color: var(--color-muted);
    background: var(--color-panel);
  }
  .patch-hunk:first-child > header { border-top: 0; }
  .patch-hunk > header code { flex: 1; min-width: min(150px, 100%); overflow: hidden; font: 13px var(--font-mono); text-overflow: ellipsis; white-space: nowrap; }
  .hunk-actions { display: flex; flex-wrap: wrap; gap: 4px; }
  .hunk-actions :global(.button), .line-review-tools :global(.button) { font-size: 13px; }
  .diff-code {
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: var(--diff-line-height);
    padding: 0;
    color: var(--color-text);
    font: 13px / var(--diff-line-height) var(--font-mono);
    text-align: left;
  }
  .diff-code.add { --diff-line-color: var(--color-green); background: var(--color-add-bg); }
  .diff-code.del { --diff-line-color: var(--color-red); background: var(--color-del-bg); }
  .diff-code.meta { color: var(--color-muted); font-style: italic; }
  .diff-code.void {
    background: repeating-linear-gradient(-45deg, var(--diff-gutter-bg) 0 4px, var(--color-bg) 4px 8px);
  }
  .line-number {
    width: var(--diff-gutter);
    flex: none;
    padding: 0 .7ch 0 0;
    border-right: 1px solid var(--color-line);
    background: var(--diff-gutter-bg);
    color: var(--color-dim);
    font: inherit;
    text-align: right;
    user-select: none;
  }
  .diff-code.add .line-number, .diff-code.del .line-number {
    border-right-color: var(--diff-line-color);
    background: color-mix(in srgb, var(--diff-line-color) 15%, var(--diff-gutter-bg));
    color: var(--color-text);
  }
  .diff-code.void .line-number { background: transparent; }
  .line-marker { width: 2ch; flex: none; color: var(--diff-line-color); text-align: center; user-select: none; }
  .diff-code code { flex: 1; min-width: 0; padding: 0 .8ch; font: inherit; overflow-wrap: anywhere; tab-size: 4; white-space: pre-wrap; }
  .diff-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .diff-pair > .diff-code:first-child { border-right: 1px solid var(--color-line); }
  .diff-code.current-change .line-number:first-child, .diff-pair.current-change .line-number { box-shadow: inset 2px 0 var(--color-accent); }
  .diff-code.find-match code { background: color-mix(in srgb, var(--color-amber) 19%, transparent); }
  button.diff-code:not(:disabled) { cursor: pointer; }
  button.diff-code:hover:enabled code, .diff-code .review-line:hover { background: var(--color-selection); }
  button.diff-code[aria-pressed='true'] code { background: color-mix(in srgb, var(--color-accent) 20%, transparent); }
  .diff-code .review-line[aria-pressed='true'], button.diff-code[aria-pressed='true'] .line-number { background: var(--color-accent); color: var(--color-bg); }
  .split-lines { display: none; }
  .split .unified-lines { display: none; }
  .split .split-lines { display: block; }
  .split .revision-bar { display: grid; }
  .line-review-tools {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-height: 34px;
    padding: 3px 8px;
    border-top: 1px solid var(--color-line);
    color: var(--color-muted);
    background: var(--color-panel);
    font-size: 13px;
  }
  .line-review-tools span { flex: 1; }
  .patch-details { border-top: 1px solid var(--color-line); color: var(--color-muted); }
  .patch-details summary { padding: 6px 10px; cursor: pointer; }
  .patch-header { padding: 0 10px; font: 13px / var(--diff-line-height) var(--font-mono); overflow-wrap: anywhere; }
  @container patch (max-width: 550px) {
    .change-count { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
  }
  @container patch (max-width: 385px) {
    .diff-toolbar { height: auto; flex-wrap: wrap; gap: 2px; padding-block: 2px; }
    .diff-tools { max-width: 100%; flex-wrap: wrap; gap: 2px; }
    .diff-find { flex-wrap: wrap; }
  }
  @container patch (min-width: 720px) {
    .diff-viewer:not(.unified) .unified-lines { display: none; }
    .diff-viewer:not(.unified) .split-lines { display: block; }
    .diff-viewer:not(.unified) .revision-bar { display: grid; }
  }
</style>
