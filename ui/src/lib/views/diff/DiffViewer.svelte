<script lang="ts" module>
  const readingPositions = new Map<string, { header: string; body: string; offset: number; changeOffset?: number }>();
</script>

<script lang="ts">
  import { ChevronDown, ChevronUp, Copy, FileCode2, ListFilter, Search, Undo2, X } from '@lucide/svelte';
  import { tick, untrack, type Snippet } from 'svelte';
  import { createDiffBlock } from './diffBlock';
  import { createDiffSyntax } from './diffSyntax';
  import { BranchworkClient } from '../../api/client';
  import { parsePatch } from '../../git/patch';
  import type { PatchHunk, PatchLine } from '../../git/patch';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { toasts } from '../../stores/toast.svelte';

  type Side = 'before' | 'after';
  let { patch, file = '', checkout, readonly = false, staged = false, onstage, ondiscard, onstagelines, inspectBefore = false, oninspect,
    beforeLabel, afterLabel, pending = false, loading = false, error = '', toolbarTail, readingKey }: {
    patch: string;
    file?: string;
    /** Lets syntax colors read the whole file instead of guessing from a hunk. */
    checkout?: string;
    readonly?: boolean;
    staged?: boolean;
    onstage?: (hunk: number) => Promise<void>;
    ondiscard?: (hunk: number) => void;
    onstagelines?: (hunk: number, lines: number[]) => Promise<void>;
    inspectBefore?: boolean;
    oninspect?: (side: Side, start: number, end: number) => void;
    beforeLabel?: string;
    afterLabel?: string;
    pending?: boolean;
    loading?: boolean;
    error?: string;
    toolbarTail?: Snippet;
    readingKey?: string;
  } = $props();

  const parsed = $derived(parsePatch(patch));
  const syntax = $derived.by(() => {
    const client = checkout ? new BranchworkClient(checkout) : undefined;
    return createDiffSyntax(parsed, file, client && ((id, signal) => client.readBlob(id, signal)));
  });
  $effect(() => syntax.dispose);
  let filtersOpen = $state(false);
  let collapseContext = $state(false);
  let hideWhitespace = $state(false);
  const visibleHunks = $derived(readonly && hideWhitespace ? parsed.hunks.filter(hunk => !isWhitespaceOnly(hunk)) : parsed.hunks);

  // A large diff can contain tens of thousands of interactive line controls.
  // Mount only the visible layout, including when Auto responds to pane resizing.
  let width = $state(0);
  // Keep compact gutters aligned across insertions and digit boundaries.
  const compact = $derived(width > 0 && width <= 390);
  const compactGutter = $derived.by(() => {
    if (!compact) return;
    let max = 0;
    for (const hunk of parsed.hunks) {
      for (const line of hunk.unified) max = Math.max(max, line.oldLine ?? 0, line.newLine ?? 0);
    }
    return `${Math.max(3, String(max).length + 1)}ch`;
  });
  function measure(node: HTMLElement) {
    width = node.clientWidth;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) width = entry.contentRect.width;
    });
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  const split = $derived(preferences.diffLayout === 'split' || (preferences.diffLayout === 'auto' && width >= 720));

  // Search and F7 use the complete patch. Append lines a frame at a time,
  // retrying a pending scroll until its target is mounted or the file changes.
  // Keep the initial paint small. Once mounted, each static block can be
  // appended independently without revisiting earlier lines.
  const blockSize = 320;
  const batchSize = blockSize * 2;
  let pendingScroll: (() => void) | undefined;
  const plan = $derived.by(() => {
    let lines = 0;
    const hunks = visibleHunks.map(hunk => {
      const start = lines;
      lines += hunk.unified.length;
      return { hunk, start };
    });
    return { lines, hunks };
  });
  let limit = $derived(Math.min(plan.lines, blockSize));
  const rendering = $derived(limit < plan.lines);
  const displayed = $derived(rendering ? plan.hunks.filter(entry => entry.start < limit) : plan.hunks);
  $effect(() => {
    pendingScroll = undefined;
    const current = plan;
    if (current.lines <= blockSize) return;
    let frame = requestAnimationFrame(append);
    function append() {
      if (current !== plan) return;
      limit = Math.min(limit + batchSize, current.lines);
      if (pendingScroll) void tick().then(() => {
        if (current === plan && viewport?.isConnected) pendingScroll?.();
      });
      if (limit < current.lines) frame = requestAnimationFrame(append);
    }
    return () => cancelAnimationFrame(frame);
  });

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
  const matchingLines = $derived(search ? visibleHunks.flatMap(hunk =>
    hunk.unified.filter(line => line.text.toLowerCase().includes(search)).map(line => line.offset)) : []);
  let matchIndex = $state(0);
  const binary = $derived(!parsed.hunks.length && parsed.header.some(line => /^Binary files .* differ$/.test(line)));
  $effect(() => {
    matchingLines;
    matchIndex = 0;
  });
  $effect(() => {
    // The batch callback retries after the new rows mount. Subscribing to
    // rendering here would clear that retry just before the last rows mount.
    if (matchingLines[matchIndex] !== undefined && viewport) untrack(() => scrollToVisible('.current-match'));
  });

  function moveMatch(step: number) {
    if (matchingLines.length) matchIndex = (matchIndex + step + matchingLines.length) % matchingLines.length;
  }
  const changes = $derived.by(() => {
    const byOffset = new Map<number, number>();
    const starts: number[] = [];
    for (const hunk of visibleHunks) {
      let inChange = false;
      for (const line of hunk.unified) {
        if (line.kind === 'context') inChange = false;
        if (line.kind !== 'add' && line.kind !== 'del') continue;
        if (!inChange) starts.push(line.offset);
        inChange = true;
        byOffset.set(line.offset, starts.length - 1);
      }
    }
    return { byOffset, starts, count: starts.length };
  });
  let activeChange = $state(-1);
  let viewport: HTMLDivElement;
  let findInput = $state<HTMLInputElement>();
  let findButton: HTMLButtonElement;
  let findOpener: HTMLElement;
  const oldRevision = $derived(beforeLabel ?? (readonly ? 'Before' : parsed.header.includes('--- /dev/null') ? 'Empty file' : staged ? 'HEAD' : 'Index'));
  const newRevision = $derived(afterLabel ?? (readonly ? 'After' : parsed.header.includes('+++ /dev/null') ? 'Deleted file' : staged ? 'Index' : 'Working tree'));
  let selection = $state<Record<number, number[]>>({});
  let applying = $state(false);
  const mutating = $derived(applying || pending);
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
    cachedBody = undefined;
    selection = {};
    review = null;
    activeChange = -1;
    let cancelled = false;
    void tick().then(() => {
      if (cancelled || !viewport) return;
      pendingScroll = undefined;
      const saved = key && currentPatch ? readingPositions.get(key) : undefined;
      const matches = saved && !filtering ? hunks.filter(hunk => hunk.header === saved.header &&
        hunk.unified.map(line => line.raw).join('') === saved.body) : [];
      viewport.scrollTop = 0;
      if (!saved || matches.length !== 1) return;
      const restore = () => {
        const anchor = hunkElement(matches[0].index);
        const top = anchor ? hunkTop(anchor) + saved.offset : 0;
        if (rendering && (!anchor || top > viewport.scrollHeight - viewport.clientHeight)) {
          pendingScroll = restore;
        } else {
          pendingScroll = undefined;
          viewport.scrollTop = top;
        }
      };
      restore();
      if (readonly && saved.changeOffset !== undefined) {
        activeChange = changes.byOffset.get(saved.changeOffset) ?? -1;
      }
    });
    return () => { cancelled = true; };
  });

  function hunkElement(index: number) {
    return viewport.querySelector<HTMLElement>(`[data-hunk-index="${index}"]`);
  }

  function hunkTop(element: HTMLElement) {
    return element.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
  }

  function firstVisible(nodes: HTMLCollectionOf<HTMLElement>, top: number) {
    let low = 0;
    let high = nodes.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (nodes[middle].getBoundingClientRect().bottom > top) high = middle;
      else low = middle + 1;
    }
    return nodes[low];
  }

  let cachedBody: { hunk: PatchHunk; text: string } | undefined;
  function rememberPosition() {
    if (!viewport?.isConnected || !readingKey || !patch || (readonly && collapseContext)) return;
    if (pendingScroll) return;
    const top = viewport.getBoundingClientRect().top;
    const sections = viewport.getElementsByClassName('patch-hunk') as HTMLCollectionOf<HTMLElement>;
    const section = viewport.scrollTop === 0 ? sections[0] : firstVisible(sections, top);
    const hunk = section && parsed.hunks[Number(section.dataset.hunkIndex)];
    readingPositions.delete(readingKey);
    if (!section || !hunk) return;
    if (cachedBody?.hunk !== hunk) cachedBody = { hunk, text: hunk.unified.map(line => line.raw).join('') };
    const body = cachedBody.text;
    // A read-only review is keyed by revision and file. Whitespace filtering
    // can renumber the changes, so remember a line in the original patch.
    const changeOffset = readonly ? changes.starts[activeChange] : undefined;
    readingPositions.set(readingKey, { header: hunk.header, body, offset: viewport.scrollTop - hunkTop(section), changeOffset });
    if (readingPositions.size > 150) {
      const first = readingPositions.keys().next().value;
      if (first) readingPositions.delete(first);
    }
  }

  async function toggleFind(open: boolean, opener: HTMLElement = findButton) {
    if (open && !findOpen) findOpener = opener;
    findOpen = open;
    await tick();
    if (open) { findInput?.focus(); findInput?.select(); }
    else findOpener?.focus({ preventScroll: true });
  }

  function goToChange(direction: -1 | 1) {
    const next = activeChange + direction;
    if (next < 0 || next >= changes.count) return;
    activeChange = next;
    viewport.focus({ preventScroll: true });
    scrollToChange(next);
    // Several changes can fit on screen without triggering a scroll event.
    if (readonly) rememberPosition();
  }

  function scrollToChange(index: number) {
    scrollToVisible(`[data-change="${index}"]`);
  }

  function scrollToVisible(selector: string) {
    const anchor = viewport.querySelector<HTMLElement>(selector);
    pendingScroll = !anchor && rendering ? () => scrollToVisible(selector) : undefined;
    anchor?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }

  export function handleShortcuts(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.target === viewport && ['Home', 'PageUp', 'ArrowUp'].includes(event.key)) pendingScroll = undefined;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && parsed.hunks.length) {
      event.preventDefault();
      void toggleFind(true, viewport);
    } else if (event.key === 'Enter' && event.target === findInput && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      moveMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape' && findOpen) {
      event.preventDefault();
      void toggleFind(false);
    } else if (event.key === 'End' && event.target === viewport && rendering && !event.shiftKey) {
      event.preventDefault();
      pendingScroll = () => {
        viewport.scrollTop = viewport.scrollHeight;
        if (!rendering) pendingScroll = undefined;
      };
      pendingScroll();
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

  async function changeHunk(index: number, apply: (index: number) => Promise<void>) {
    const key = readingKey;
    const before = visibleHunks;
    const opener = document.activeElement;
    await apply(index);
    await tick();
    // A whole hunk disappeared. Keep F7 relative to its successor, or the
    // previous hunk at the end. Git may have renumbered the header.
    if (!viewport?.isConnected || key !== readingKey || visibleHunks.length !== before.length - 1) return;
    if (document.activeElement !== opener && document.activeElement !== document.body) return;
    const target = visibleHunks[index] ?? visibleHunks[index - 1];
    const expected = before[index + 1] ?? before[index - 1];
    if (!target || !expected || target.unified.length !== expected.unified.length ||
        target.unified.some((line, i) => line.raw !== expected.unified[i].raw)) return;
    const firstLine = target.unified.find(line => changes.byOffset.has(line.offset));
    if (!firstLine) return;
    activeChange = changes.byOffset.get(firstLine.offset)!;
    viewport.focus({ preventScroll: true });
    const anchor = hunkElement(target.index);
    if (anchor) anchor.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    else scrollToChange(activeChange);
  }

  async function mutate(action: () => Promise<void>) {
    if (mutating) return;
    applying = true;
    try { await action(); }
    catch (error) { toasts.notifyError(error); }
    finally { applying = false; }
  }

  function toggle(hunk: number, index: number, selected: number[]) {
    selection[hunk] = selected.includes(index) ? selected.filter(line => line !== index) : [...selected, index];
  }
  function reviewLine(side: Side, line: number, extend: boolean) {
    review = { side, anchor: extend && review?.side === side ? review.anchor : line, end: line };
  }
  function reviewKey(event: KeyboardEvent, currentTarget: HTMLButtonElement, side: Side, line: number) {
    if (event.shiftKey && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      reviewLine(side, line, true);
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const buttons = Array.from(viewport.querySelectorAll<HTMLButtonElement>(`[data-review-side="${side}"]`));
    const adjacent = buttons[buttons.indexOf(currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!adjacent) return;
    adjacent.focus();
    if (event.shiftKey) {
      if (review?.side !== side) reviewLine(side, line, false);
      reviewLine(side, Number(adjacent.textContent), true);
    }
  }

  function attachBlock(node: HTMLElement, get: () => { hunk: PatchHunk; start: number; end: number; selectable: boolean }) {
    $effect(() => {
      const block = get();
      const { rows, lines, buttons, numbers } = createDiffBlock(node, {
        ...block, split, changes: changes.byOffset, inspect: readonly && !!oninspect, inspectBefore
      });
      $effect(() => syntax.highlight(node, lines, block.hunk));
      if (rows.some(row => row.line.kind === 'context')) $effect(() => {
        let next: HTMLElement | null = null;
        for (let i = rows.length - 1; i >= 0; i--) {
          const { element, line } = rows[i];
          if (!visibleLine(line)) {
            element.remove();
            continue;
          }
          if (!element.parentNode) node.insertBefore(element, next);
          next = element;
        }
      });
      $effect(() => {
        for (const { element, change } of rows) element.classList.toggle('current-change', change === activeChange);
      });
      $effect(() => {
        for (const { element, line } of lines) {
          const match = !!search && line.text.toLowerCase().includes(search);
          element.classList.toggle('find-match', match);
          element.classList.toggle('current-match', match && matchingLines[matchIndex] === line.offset);
        }
      });
      if (buttons.length) $effect(() => {
        const selected = selection[block.hunk.index] ?? [];
        for (const { element, index } of buttons) {
          element.disabled = mutating;
          element.ariaPressed = String(selected.includes(index));
        }
      });
      if (numbers.length) $effect(() => {
        for (const { element, number, side } of numbers) {
          element.ariaPressed = String(review?.side === side && first !== null && last !== null && number >= first && number <= last);
        }
      });
    });
    node.onclick = event => {
      const target = event.target instanceof Element && event.target.closest('button');
      if (!target || target.disabled) return;
      if (target.dataset.index !== undefined) {
        const index = get().hunk.index;
        toggle(index, Number(target.dataset.index), selection[index] ?? []);
      } else if (target.dataset.reviewSide) {
        reviewLine(target.dataset.reviewSide as Side, Number(target.textContent), event.shiftKey);
      }
    };
    node.onkeydown = event => {
      const target = event.target;
      if (target instanceof HTMLButtonElement && target.dataset.reviewSide) {
        reviewKey(event, target, target.dataset.reviewSide as Side, Number(target.textContent));
      }
    };
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (shortcuts apply inside the diff) -->
<section use:measure aria-label="File diff" class="diff-viewer" class:split onkeydown={handleShortcuts}>
  <header class="diff-toolbar">
    <div class="diff-title" title={file || 'Diff'}>
      <FileCode2 size={15} aria-hidden="true" />
      <strong class="file-path">{#if file.includes('/')}<span>{file.slice(0, file.lastIndexOf('/') + 1)}</span>{/if}<bdi>{file.slice(file.lastIndexOf('/') + 1) || 'Diff'}</bdi></strong>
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
        if (matchingLines.length) scrollToVisible('.current-match');
        else if (activeChange >= 0) scrollToChange(activeChange);
      }} options={[{value:'auto',label:'Auto'},{value:'split',label:'Side by side'},{value:'unified',label:'Unified'}]} />
      <button type="button" class="diff-icon" bind:this={findButton} aria-label="Find in diff" title="Find in diff" aria-keyshortcuts="Control+F Meta+F" aria-expanded={findOpen} disabled={!parsed.hunks.length && !findOpen} onclick={() => toggleFind(!findOpen)}><Search size={15} /></button>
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
      <span aria-live="polite">{search ? matchingLines.length ? `${matchIndex + 1} of ${matchingLines.length}` : 'No matches' : ''}</span>
      <button type="button" class="diff-icon" aria-label="Previous matching line" title="Previous matching line (Shift+Enter)" disabled={matchingLines.length < 2} onclick={() => moveMatch(-1)}><ChevronUp size={16} /></button>
      <button type="button" class="diff-icon" aria-label="Next matching line" title="Next matching line (Enter)" disabled={matchingLines.length < 2} onclick={() => moveMatch(1)}><ChevronDown size={16} /></button>
      <button type="button" class="diff-icon" aria-label="Close find" title="Close find (Escape)" onclick={() => toggleFind(false)}><X size={15} /></button>
    </div>
  {/if}
  {#if parsed.hunks.length || readonly}
    <div class="revision-bar" role="group" aria-label="Compared revisions">
      <div><span class="revision-mark before"></span><span class="revision-label" title={oldRevision}>{oldRevision}</span></div>
      <div>
        <span class="revision-mark after"></span><span class="revision-label" title={newRevision}>{newRevision}</span>
        {#if rendering}<span class="rendering" role="status">Rendering large diff…</span>{/if}
      </div>
    </div>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable diff needs keyboard focus) -->
  <div class="patch-viewport" role="region" aria-label="Diff content" tabindex="0" bind:this={viewport}
    style:--diff-gutter={compactGutter}
    onscroll={rememberPosition} onwheel={() => pendingScroll = undefined}>
    {#if error}
      <p class="diff-message error" role="alert">{error}</p>
    {:else if loading}
      <p class="diff-message" role="status">Loading diff…</p>
    {:else if binary}
      <p class="diff-message">Binary file changed. No text diff is available.</p>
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
    {#each displayed as { hunk, start } (hunk.offset)}
      {@const count = limit - start}
      {@const rows = Math.min(count, split ? hunk.rows.length : hunk.unified.length)}
      {@const offset = start % blockSize}
      {@const incomplete = count < hunk.unified.length}
      {@const selected = selection[hunk.index] ?? []}
      {@const selectable = !readonly && !!onstagelines && partialFile && !hunk.unified.some(line => line.kind === 'meta')}
      <section class="patch-hunk" data-hunk-index={hunk.index}>
        <header>
          <code>{hunk.header}</code>
          <div class="hunk-actions">
            <Button size="sm" variant="ghost" onclick={() => copyHunk(hunk)}>{#snippet icon()}<Copy size={12} />{/snippet}Copy</Button>
            {#if !readonly && onstage}
              <Button size="sm" disabled={mutating || incomplete} onclick={() => mutate(() => changeHunk(hunk.index, onstage))}>{staged ? 'Unstage hunk' : 'Stage hunk'}</Button>
            {/if}
            {#if !readonly && !staged && partialFile && ondiscard}
              <Button size="sm" variant="ghost" disabled={mutating || incomplete} onclick={() => ondiscard(hunk.index)}>{#snippet icon()}<Undo2 size={12} />{/snippet}Discard hunk</Button>
            {/if}
          </div>
        </header>
        <!-- Align with patch batches so appending rows never replaces a focused line or text selection. -->
        {#each Array(Math.ceil((offset + rows) / blockSize)) as _, page}
          {@const start = Math.max(0, page * blockSize - offset)}
          {@const end = Math.min((page + 1) * blockSize - offset, rows)}
          <div class:split-lines={split} class:unified-lines={!split} use:attachBlock={() => ({ hunk, start, end, selectable })}></div>
        {/each}
        {#if selectable && selected.length && onstagelines}
          <div class="line-review-tools">
            <span>{selected.length > 200 ? 'Choose up to 200 changed lines.' : selected.length === 1 ? '1 line selected' : `${selected.length} lines selected`}</span>
            <Button size="sm" disabled={mutating || incomplete || selected.length > 200} onclick={() => mutate(() => onstagelines(hunk.index, [...selected].sort((a, b) => a - b)))}>
              {staged ? 'Unstage selected lines' : 'Stage selected lines'}
            </Button>
            <Button size="sm" variant="ghost" disabled={mutating} onclick={() => selection[hunk.index] = []}>Clear</Button>
          </div>
        {/if}
      </section>
    {/each}
    {#if !rendering && parsed.header.length}
      <details class="patch-details" open={parsed.hunks.length === 0 && !binary}>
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
  .file-path { display: flex; overflow: hidden; color: var(--color-text); font: 500 13px var(--font-sans); text-overflow: ellipsis; white-space: nowrap; }
  .file-path :is(span, bdi) { overflow: hidden; text-overflow: ellipsis; }
  .file-path span { color: var(--color-muted); }
  .file-path bdi { flex: none; max-width: 100%; }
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
  .diff-find input { min-width: 0; width: min(50%, 280px); min-height: 25px; padding: 2px 6px; }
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
  .rendering { margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
  .split-lines, .unified-lines { contain: layout style; }
  .patch-hunk :global {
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
    .line-marker { width: 2ch; flex: none; color: var(--diff-line-color); text-align: center; user-select: none; }
    .diff-code code { flex: 1; min-width: 0; padding: 0 .8ch; font: inherit; overflow-wrap: anywhere; tab-size: 4; white-space: pre-wrap; }
    .diff-code.add code .word-change { background: color-mix(in srgb, var(--color-green) 26%, transparent); border-radius: 3px; }
    .diff-code.del code .word-change { background: color-mix(in srgb, var(--color-red) 32%, transparent); border-radius: 3px; }
    .diff-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .diff-pair > .diff-code:first-child { border-right: 1px solid var(--color-line); }
    .diff-code.current-change .line-number:first-child, .diff-pair.current-change .line-number { box-shadow: inset 2px 0 var(--color-accent); }
    .diff-code.find-match code { background: color-mix(in srgb, var(--color-amber) 19%, transparent); }
    .diff-code.current-match code { box-shadow: inset 3px 0 var(--color-amber); background: color-mix(in srgb, var(--color-amber) 36%, transparent); }
    button.diff-code:not(:disabled) { cursor: pointer; }
    button.diff-code:hover:enabled code, .diff-code .review-line:hover { background: var(--color-selection); }
    button.diff-code[aria-pressed='true'] code { background: color-mix(in srgb, var(--color-accent) 20%, transparent); }
    .diff-code .review-line[aria-pressed='true'], button.diff-code[aria-pressed='true'] .line-number { background: var(--color-accent); color: var(--color-bg); }
  }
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
  @container patch (max-width: 675px) {
    .diff-toolbar { height: auto; flex-wrap: wrap; gap: 2px; padding-block: 2px; }
    .diff-title { flex-basis: 100%; }
    .diff-tools { max-width: 100%; flex-wrap: wrap; gap: 2px; margin-left: auto; }
    .diff-find { gap: 4px; }
    .diff-find span { white-space: nowrap; }
  }
  @container patch (max-width: 500px) {
    .diff-tools { gap: 1px; }
    .diff-tools :global(.segmented button) { padding-inline: 3px; }
    .diff-tools :global(.icon-button.md), .diff-tools .diff-icon { width: 23px; height: 24px; }
  }
  @container patch (max-width: 390px) {
    .diff-find { flex-wrap: wrap; }
    .diff-find input { flex: 1; min-width: 8ch; }
    .diff-find span { flex: none; }
    .patch-hunk :global(.line-number) { padding-inline: .35ch; }
    .patch-hunk :global(.line-marker) { width: 1.25ch; }
    .patch-hunk :global(.diff-code code) { padding-inline: .35ch; }
  }
  @container patch (max-width: 240px) {
    .diff-toolbar, .diff-find { padding-inline: 4px; }
    .diff-tools :global(.segmented) { flex: 1 0 100%; flex-wrap: wrap; }
    .diff-tools :global(.segmented button) { flex: auto; white-space: nowrap; font-size: 12px; padding-inline: 2px; }
    .diff-find input[type="search"] { flex-basis: 75%; }
    .diff-find span { flex: 1; }
    .revision-bar { font-size: 12px; }
    .revision-bar > div { padding-inline: 6px; gap: 4px; }
    .split .revision-bar > div { padding-inline: 3px; gap: 2px; }
    .line-review-tools :global(.button) { max-width: 100%; white-space: normal; }
  }
</style>
