<script lang="ts">
  import { untrack } from 'svelte';
  import { ArrowDownUp } from '@lucide/svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { loadComparison, loadUniqueCommits, rememberedComparison, type ComparisonBase } from '../git/comparison';
  import type { ToolTab } from '../stores/toolTabs.svelte';
  import type { CommitDiffEntry } from '../stores/diffTabs.svelte';

  /** Chooses two revisions; the comparison itself opens as a diff tab (docs/dialog-design.md). */
  let { open = $bindable(false), onopen, onreview }: {
    open?: boolean;
    onopen: (entry: CommitDiffEntry) => void;
    onreview?: (entry: Extract<ToolTab, { kind: 'commits' }>) => void;
  } = $props();
  const branchOptions = $props.id();
  let from = $state('HEAD');
  let to = $state('');
  let base = $state<ComparisonBase>('tip');
  let loading = $state(false);
  let error = $state('');
  let empty = $state('');
  let destination: HTMLInputElement;
  let request = 0;

  $effect(() => {
    const checkout = checkoutStore.id;
    if (!open || !checkout) return;
    untrack(() => {
      const selected = checkoutStore.activeCommit;
      const saved = rememberedComparison(checkout);
      const parent = selected && selected.id === checkoutStore.status?.head ? selected.parents[0] : undefined;
      from = saved?.from ?? (parent || 'HEAD');
      to = saved?.to ?? (selected?.id || 'HEAD');
      base = saved?.base ?? 'tip';
      invalidate();
    });
    return () => { request++; };
  });

  function invalidate() {
    request++;
    loading = false;
    empty = '';
    error = '';
  }

  function swap() {
    invalidate();
    [from, to] = [to, from];
  }

  async function compare(commits = false) {
    if (!from.trim() || !to.trim() || loading) return;
    const checkout = checkoutStore.id;
    const current = ++request;
    loading = true;
    error = '';
    empty = '';
    try {
      const entry = await (commits ? loadUniqueCommits : loadComparison)(checkout, { from, to, base });
      if (current !== request || checkoutStore.id !== checkout) return;
      if (entry) {
        open = false;
        if ('kind' in entry) onreview?.(entry);
        else onopen(entry);
      } else if (commits) empty = 'Neither revision has unique commits.';
      else empty = base === 'merge-base' ? 'No files changed on the To side since the common ancestor.'
        : 'The files match. The commit histories may still differ.';
    } catch (cause) {
      if (current === request) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current === request) loading = false;
    }
    if (current === request && open && document.activeElement === document.body) destination?.focus();
  }
</script>

<Modal title="Compare revisions" popover={true} size="sm" bind:open {error}>
  <form id="compare-form" class="field-group" onsubmit={event => { event.preventDefault(); void compare(); }}>
    <div class="endpoints">
      <label>From<input bind:value={from} list={branchOptions} placeholder="Branch or full commit ID" spellcheck="false" required oninput={invalidate} /></label>
      <label>To<input bind:this={destination} bind:value={to} list={branchOptions} placeholder="Branch or full commit ID" spellcheck="false" required oninput={invalidate} /></label>
      <datalist id={branchOptions}>
        <option value="HEAD"></option>
        {#each checkoutStore.branches as branch (branch)}<option value={branch}></option>{/each}
      </datalist>
      <IconButton label="Swap revisions" onclick={swap}><ArrowDownUp size={16} /></IconButton>
    </div>
    <label>Base
      <select bind:value={base} onchange={invalidate}>
        <option value="tip">Compare tips</option>
        <option value="merge-base">Changes since common ancestor</option>
      </select>
    </label>
  </form>
  {#if loading}<Verdict tone="busy">Comparing…</Verdict>
  {:else if empty}<Verdict tone="info" note={empty}>No differences</Verdict>{/if}
  {#snippet footer()}
    {#if onreview}
      <Button disabled={loading || !from.trim() || !to.trim()} onclick={() => compare(true)}>Compare commits</Button>
    {/if}
    <Button type="submit" variant="primary" form="compare-form" disabled={loading || !from.trim() || !to.trim()}>Compare</Button>
  {/snippet}
</Modal>

<style>
  .endpoints { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; }
  .endpoints label, .endpoints input { min-width: 0; width: 100%; }
  .endpoints :global(button) { grid-column: 2; grid-row: 1 / 3; }
</style>
