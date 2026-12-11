<script lang="ts">
  import { Copy, Search, Undo2 } from '@lucide/svelte';
  import { parsePatch } from '../../git/patch';
  import type { PatchHunk, PatchLine } from '../../git/patch';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { toasts } from '../../stores/toast.svelte';

  type Side = 'before' | 'after';
  let { patch, file = '', readonly = false, staged = false, onstage, ondiscard, onstagelines, inspectBefore = false, oninspect }: {
    patch: string;
    file?: string;
    readonly?: boolean;
    staged?: boolean;
    onstage?: (hunk: number) => Promise<void>;
    ondiscard?: (hunk: number) => void;
    onstagelines?: (hunk: number, lines: number[]) => Promise<void>;
    inspectBefore?: boolean;
    oninspect?: (side: Side, start: number, end: number) => void;
  } = $props();

  const parsed = $derived(parsePatch(patch));
  const partialFile = $derived(
    parsed.header.some(line => /^index .* (100644|100755)$/.test(line)) &&
    !parsed.header.some(line => /^(old mode |new mode |--- \/dev\/null$|\+\+\+ \/dev\/null$)/.test(line))
  );
  let findOpen = $state(false);
  let find = $state('');
  const search = $derived(findOpen ? find.toLowerCase() : '');
  let selection = $state<Record<number, number[]>>({});
  let mutating = $state(false);
  let review = $state<{ side: Side; anchor: number; end: number } | null>(null);
  const first = $derived(review && Math.min(review.anchor, review.end));
  const last = $derived(review && Math.max(review.anchor, review.end));
  const invalidRange = $derived(first !== null && last !== null && last - first >= 200);

  $effect(() => {
    patch;
    file;
    staged;
    selection = {};
    review = null;
  });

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
  {#if selectable && index !== undefined && (line.kind === 'add' || line.kind === 'del')}
    <button
      type="button"
      class="diff-code {line.kind}"
      class:find-match={match}
      aria-pressed={selected.includes(index)}
      aria-label={`${line.kind === 'add' ? 'Added line' : line.kind === 'del' ? 'Removed line' : 'Line'} ${line.newLine ?? line.oldLine}${line.text ? `, ${line.text}` : ''}`}
      disabled={mutating}
      onclick={() => toggle(hunk, index, selected)}
    >{@render lineContent(line, layout)}</button>
  {:else}
    <div class="diff-code {line.kind}" class:find-match={match}>{@render lineContent(line, layout)}</div>
  {/if}
{/snippet}

<div class="diff-viewer" class:unified={preferences.diffLayout === 'unified'} class:split={preferences.diffLayout === 'split'}>
  <div class="diff-toolbar">
    <span class="file-path">{file || 'Diff'}</span>
    <div>
      <SegmentedControl label="Diff layout" bind:value={preferences.diffLayout} onchange={(value) => preferences.setDiffLayout(value as typeof preferences.diffLayout)} options={[{value:'auto',label:'Auto'},{value:'split',label:'Split'},{value:'unified',label:'Unified'}]} />
      <Button size="sm" onclick={() => findOpen = !findOpen}>{#snippet icon()}<Search size={13} />{/snippet}Find</Button>
    </div>
  </div>
  {#if findOpen}<label class="diff-find">Find in diff<input bind:value={find} placeholder="Search text" /></label>{/if}
  {#if !patch}
    <div class="empty-state"><h3>No diff to display</h3><p>Select a changed file.</p></div>
  {:else}
    {#each parsed.header as line}<div class="patch-header">{line}</div>{/each}
    {#each parsed.hunks as hunk (hunk.offset)}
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
            {@render diffLine(line, 'unified', hunk.index, selected, selectable)}
          {/each}
        </div>
        <div class="split-lines">
          {#each hunk.rows as row}
            <div class="diff-pair">
              {@render diffLine(row.before, 'before', hunk.index, selected, selectable)}
              {@render diffLine(row.after, 'after', hunk.index, selected, selectable)}
            </div>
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
  {/if}
  {#if oninspect && patch && parsed.hunks.length}
    <div class="line-review-tools">
      {#if review && first !== null && last !== null}
        <span aria-live="polite">{invalidRange ? 'Choose up to 200 lines.' : `${review.side === 'before' ? 'Before' : 'After'} ${first === last ? 'line ' + first : 'lines ' + first + '–' + last}`}</span>
        <Button size="sm" disabled={invalidRange} onclick={() => { if (review && first !== null && last !== null) oninspect(review.side, first, last); }}>Inspect lines</Button>
        <Button size="sm" variant="ghost" onclick={() => review = null}>Clear</Button>
      {:else}<span>Select a line number. Hold Shift to select a range.</span>{/if}
    </div>
  {/if}
</div>

<style>
  button.diff-code:not(:disabled) { cursor: pointer; }
  .review-line { cursor: pointer; }
  .review-line[aria-pressed='true'], button.diff-code[aria-pressed='true'] .line-number { background: var(--color-accent); color: var(--color-panel); }
</style>
