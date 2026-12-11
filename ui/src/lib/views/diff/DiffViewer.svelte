<script lang="ts">
  import { Copy, Search, Undo2 } from '@lucide/svelte';
  import { parsePatch } from '../../git/patch';
  import type { PatchHunk, PatchLine } from '../../git/patch';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { toasts } from '../../stores/toast.svelte';

  let { patch, file = '', readonly = false, staged = false, onstage, ondiscard, onstagelines }: {
    patch: string;
    file?: string;
    readonly?: boolean;
    staged?: boolean;
    onstage?: (hunk: number) => Promise<void>;
    ondiscard?: (hunk: number) => void;
    onstagelines?: (hunk: number, lines: number[]) => Promise<void>;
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

  $effect(() => {
    patch;
    file;
    staged;
    selection = {};
  });

  async function copyHunk(hunk: PatchHunk) {
    try {
      await navigator.clipboard.writeText(hunk.header + '\n' + hunk.unified.map(line => line.raw).join(''));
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
</script>

{#snippet lineContent(line: PatchLine, layout: 'unified' | 'before' | 'after')}
  {#if layout !== 'after'}<span class="line-number">{line.oldLine ?? ''}</span>{/if}
  {#if layout !== 'before'}<span class="line-number">{line.newLine ?? ''}</span>{/if}
  {#if layout === 'unified'}<span class="line-marker">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span>{/if}
  <code>{line.text}</code>
{/snippet}

{#snippet diffLine(line: PatchLine, layout: 'unified' | 'before' | 'after', hunk: number, selected: number[], selectable: boolean)}
  {@const match = search !== '' && line.text.toLowerCase().includes(search)}
  {@const index = line.bodyIndex}
  {#if selectable && index !== undefined && (readonly || line.kind === 'add' || line.kind === 'del')}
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
            {#if !readonly && !staged && ondiscard}
              <Button size="sm" variant="ghost" disabled={mutating} onclick={() => ondiscard(hunk.index)}>{#snippet icon()}<Undo2 size={12} />{/snippet}Discard hunk</Button>
            {/if}
          </div>
        </header>
        <div class="unified-lines">
          {#each hunk.unified as line}
            {@render diffLine(line, 'unified', hunk.index, selected, readonly || selectable)}
          {/each}
        </div>
        <div class="split-lines">
          {#each hunk.rows as row}
            <div class="diff-pair">
              {@render diffLine(row.before, 'before', hunk.index, selected, readonly || selectable)}
              {@render diffLine(row.after, 'after', hunk.index, selected, readonly || selectable)}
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
</div>

<style>
  button.diff-code:not(:disabled) { cursor: pointer; }
  button.diff-code[aria-pressed='true'] .line-number { background: var(--color-accent); color: var(--color-panel); }
</style>
