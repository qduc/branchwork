<script lang="ts" module>
  type RememberedComparison = { from: string; to: string; base: 'tip' | 'merge-base'; file?: string };
  const rememberedComparisons = new Map<string, RememberedComparison>();
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { FileCode2 } from '@lucide/svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import FileStatusBadge from '../components/ui/FileStatusBadge.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import DiffViewer from '../views/diff/DiffViewer.svelte';
  import type { ChangedFile } from '../types/git';

  type Comparison = { base: string; to: string; files: ChangedFile[] };
  type Result = { checkout: string; from: string; to: string; beforeLabel: string; afterLabel: string; files: ChangedFile[] };

  let { open = $bindable(false), initialRef }: { open?: boolean; initialRef?: string } = $props();
  const branchOptions = $props.id();
  let from = $state('HEAD');
  let to = $state('');
  let base = $state<'tip' | 'merge-base'>('tip');
  let comparison = $state<Result | null>(null);
  let selected = $state<ChangedFile | null>(null);
  let patch = $state('');
  let loading = $state(false);
  let patchLoading = $state(false);
  let error = $state('');
  let patchError = $state('');
  let comparisonRequest = 0;
  let patchRequest = 0;

  $effect(() => {
    const checkout = checkoutStore.id;
    const target = initialRef;
    if (!open || !checkout) return;
    untrack(() => {
      const selected = checkoutStore.activeCommit;
      const remembered = target ? undefined : rememberedComparisons.get(checkout);
      const parent = !target && selected && selected.id === checkoutStore.status?.head
        ? selected.parents[0] : undefined;
      from = remembered?.from ?? (parent || 'HEAD');
      to = remembered?.to ?? (target || selected?.id || 'HEAD');
      base = remembered?.base ?? 'tip';
      void review();
    });
    return () => { comparisonRequest++; patchRequest++; };
  });

  function label(revision: string) {
    return /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(revision) ? revision.slice(0, 12) : revision;
  }

  async function review() {
    const fromRef = from.trim();
    const toRef = to.trim();
    if (!fromRef || !toRef) return;
    const checkout = checkoutStore.id;
    const selectedBase = base;
    const saved = rememberedComparisons.get(checkout);
    const file = saved?.from === fromRef && saved.to === toRef && saved.base === selectedBase ? saved.file : undefined;
    const remembered = { from: fromRef, to: toRef, base: selectedBase, file };
    rememberedComparisons.set(checkout, remembered);
    const request = ++comparisonRequest;
    const current = () => open && checkoutStore.id === checkout && request === comparisonRequest;
    patchRequest++;
    comparison = null;
    selected = null;
    patch = patchError = error = '';
    patchLoading = false;
    loading = true;
    try {
      const data = await new BranchworkClient(checkout).compare({ from: fromRef, to: toRef, mode: 'files', base: selectedBase });
      if (!current()) return;
      const result = data as unknown as Comparison;
      comparison = {
        checkout, from: result.base, to: result.to, files: result.files,
        beforeLabel: selectedBase === 'merge-base' ? `Merge base ${label(result.base)}` : label(fromRef),
        afterLabel: label(toRef),
      };
      const preferredFile = result.files.find(item => item.path === file) ?? result.files[0];
      if (preferredFile) void show(preferredFile);
    } catch (cause) {
      if (current()) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current()) loading = false;
    }
  }

  async function show(file: ChangedFile) {
    const result = comparison;
    if (!result || result.checkout !== checkoutStore.id || (file.path === selected?.path && !patchError)) return;
    const request = ++patchRequest;
    const current = () => open && checkoutStore.id === result.checkout && request === patchRequest;
    selected = file;
    const remembered = rememberedComparisons.get(result.checkout);
    if (remembered) remembered.file = file.path;
    patch = patchError = '';
    patchLoading = true;
    try {
      const value = await new BranchworkClient(result.checkout).compareFile({ from: result.from, to: result.to, file: file.path, oldPath: file.oldPath });
      if (current()) patch = value;
    } catch (cause) {
      if (current()) patchError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current()) patchLoading = false;
    }
  }

  function navigateFiles(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
    const { key, currentTarget } = event;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const row = key === 'Home' ? currentTarget.parentElement?.firstElementChild
      : key === 'End' ? currentTarget.parentElement?.lastElementChild
      : key === 'ArrowUp' ? currentTarget.previousElementSibling : currentTarget.nextElementSibling;
    if (row instanceof HTMLButtonElement) {
      row.focus();
      row.click();
    }
  }
</script>

<Modal title="Compare revisions" subtitle={checkoutStore.status?.repo} size="xl" bind:open {error}>
  <form class="revisions" onsubmit={(event) => { event.preventDefault(); void review(); }}>
    <label>From revision<input bind:value={from} list={branchOptions} placeholder="Branch or full commit ID" spellcheck="false" required /></label>
    <label>To revision<input bind:value={to} list={branchOptions} placeholder="Branch or full commit ID" spellcheck="false" required /></label>
    <datalist id={branchOptions}>
      <option value="HEAD"></option>
      {#each checkoutStore.branches as branch (branch)}<option value={branch}></option>{/each}
    </datalist>
    <label>Comparison base
      <select bind:value={base}>
        <option value="tip">Compare tips</option>
        <option value="merge-base">Changes since common ancestor</option>
      </select>
    </label>
    <Button type="submit" disabled={!from.trim() || !to.trim()}>Load changed files</Button>
  </form>

  <div class="comparison">
    <section class="files" aria-label="Changed files">
      <h3>Changed files{#if comparison} <span>{comparison.files.length}</span>{/if}</h3>
      <div class="file-list">
        {#if loading}<p role="status">Loading changed files…</p>
        {:else if comparison}
          {#each comparison.files as file (file.path)}
            <button type="button" class="file" class:selected={file.path === selected?.path}
              aria-current={file.path === selected?.path ? 'true' : undefined}
              tabindex={file.path === selected?.path ? 0 : -1}
              title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
              onclick={() => show(file)} onkeydown={navigateFiles}>
              <FileCode2 size={14} aria-hidden="true" />
              <span class="path"><code>{file.path}</code>{#if file.oldPath}<small>from {file.oldPath}</small>{/if}</span>
              <FileStatusBadge status={file.status} />
            </button>
          {:else}<p>No changed files.</p>{/each}
        {/if}
      </div>
    </section>
    <div class="preview">
      {#if comparison && selected}
        <DiffViewer {patch} file={selected.path} readonly error={patchError} loading={patchLoading}
          beforeLabel={comparison.beforeLabel} afterLabel={comparison.afterLabel}
          readingKey={JSON.stringify([comparison.checkout, comparison.from, comparison.to, selected.path, selected.oldPath])} />
      {/if}
    </div>
  </div>
</Modal>

<style>
  .revisions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, auto) auto; align-items: end; gap: 10px; }
  .revisions :is(input, select) { width: 100%; min-width: 0; }
  .revisions :global(.button) { height: 30px; }
  .comparison { display: grid; grid-template-columns: minmax(150px, 24%) minmax(0, 1fr); min-height: 270px; height: min(57dvh, 580px); border: 1px solid var(--color-line); border-radius: 4px; background: var(--color-bg); }
  .files, .preview { display: flex; min-width: 0; min-height: 0; }
  .files { flex-direction: column; border-right: 1px solid var(--color-line); }
  h3 { display: flex; align-items: center; justify-content: space-between; min-height: 34px; margin: 0; padding: 0 9px; border-bottom: 1px solid var(--color-line); background: var(--color-panel); font-size: 13px; }
  h3 span, .file-list p { color: var(--color-muted); }
  .file-list { overflow: auto; }
  .file-list p { margin: 0; padding: 8px 9px; overflow-wrap: anywhere; }
  .file { display: flex; align-items: center; gap: 7px; width: 100%; min-height: 30px; padding: 4px 7px; text-align: left; }
  .file:hover, .file.selected { background: var(--color-selection); }
  .file:focus-visible { outline-offset: -2px; }
  .file > :global(svg) { flex: none; color: var(--color-accent); }
  .path { display: grid; flex: 1; min-width: 0; }
  .path > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .path small { color: var(--color-muted); }
  @media (max-width: 760px) {
    .revisions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .comparison { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 115px) minmax(230px, 1fr); min-height: 345px; }
    .files { border-right: 0; border-bottom: 1px solid var(--color-line); }
  }
</style>
