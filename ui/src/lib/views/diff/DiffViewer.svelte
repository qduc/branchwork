<script lang="ts">
  import { onMount } from 'svelte';
  import { Copy, Search, Undo2 } from '@lucide/svelte';
  import { parsePatch } from '../../git/patch';
  import type { PatchHunk } from '../../git/patch';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { toasts } from '../../stores/toast.svelte';
  let { patch, file = '', readonly = false, staged = false, onstage, ondiscard, onstagelines }: {
    patch: string;
    file?: string;
    readonly?: boolean;
    staged?: boolean;
    onstage?: (hunk: number) => void;
    ondiscard?: (hunk: number) => void;
    onstagelines?: (hunk: number, lines: number[]) => void;
  } = $props();
  const parsed = $derived(parsePatch(patch));
  let findOpen = $state(false);
  let find = $state('');
  let selected = $state(new Set<number>());
  function copyHunk(hunk: PatchHunk) { void navigator.clipboard.writeText(hunk.header + '\n' + hunk.unified.map(line => line.raw).join('')); toasts.notify('Hunk copied.', 'success'); }
</script>
<div class="diff-viewer" class:unified={preferences.diffLayout === 'unified'} class:split={preferences.diffLayout === 'split'}>
  <div class="diff-toolbar"><span class="file-path">{file || 'Diff'}</span><div><SegmentedControl label="Diff layout" bind:value={preferences.diffLayout} onchange={(value) => preferences.setDiffLayout(value as typeof preferences.diffLayout)} options={[{value:'auto',label:'Auto'},{value:'split',label:'Split'},{value:'unified',label:'Unified'}]} /><Button size="sm" onclick={() => findOpen = !findOpen}>{#snippet icon()}<Search size={13} />{/snippet}Find</Button></div></div>
  {#if findOpen}<label class="diff-find">Find in diff<input bind:value={find} placeholder="Search text" /></label>{/if}
  {#if !patch}<div class="empty-state"><h3>No diff to display</h3><p>Select a changed file.</p></div>
  {:else}
    {#each parsed.header as line}<div class="patch-header">{line}</div>{/each}
    {#each parsed.hunks as hunk (hunk.offset)}
      <section class="patch-hunk" data-hunk-index={hunk.index}>
        <header><code>{hunk.header}</code><div class="hunk-actions"><Button size="sm" variant="ghost" onclick={() => copyHunk(hunk)}>{#snippet icon()}<Copy size={12} />{/snippet}Copy</Button>{#if !readonly}<Button size="sm" onclick={() => onstage?.(hunk.index)}>{staged ? 'Unstage hunk' : 'Stage hunk'}</Button>{#if !staged}<Button size="sm" variant="ghost" onclick={() => ondiscard?.(hunk.index)}>{#snippet icon()}<Undo2 size={12} />{/snippet}Discard</Button>{/if}{/if}</div></header>
        <div class="unified-lines">{#each hunk.unified as line}<button class:find-match={find && line.text.toLowerCase().includes(find.toLowerCase())} class="diff-code {line.kind}" aria-pressed={selected.has(line.offset)} onclick={() => { const next = new Set(selected); next.has(line.offset) ? next.delete(line.offset) : next.add(line.offset); selected = next; }}><span class="line-number">{line.oldLine ?? ''}</span><span class="line-number">{line.newLine ?? ''}</span><span class="line-marker">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span><code>{line.text}</code></button>{/each}</div>
        <div class="split-lines">{#each hunk.rows as row}<div class="diff-pair"><div class="diff-code {row.before.kind}"><span class="line-number">{row.before.oldLine ?? ''}</span><code>{row.before.text}</code></div><div class="diff-code {row.after.kind}"><span class="line-number">{row.after.newLine ?? ''}</span><code>{row.after.text}</code></div></div>{/each}</div>
      </section>
    {/each}
    {#if selected.size}<div class="line-review-tools"><span>{selected.size} lines selected</span><Button size="sm" disabled={readonly} onclick={() => {
      const offsets = [...selected];
      const hunk = parsed.hunks.find(candidate => candidate.unified.some(line => offsets.includes(line.offset)));
      if (hunk) onstagelines?.(hunk.index, offsets.filter(offset => hunk.unified.some(line => line.offset === offset)));
    }}>{staged ? 'Unstage selected lines' : 'Stage selected lines'}</Button><Button size="sm" variant="ghost" onclick={() => selected = new Set()}>Clear</Button></div>{/if}
  {/if}
</div>
