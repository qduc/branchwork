<script lang="ts">
  import { untrack } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import Verdict from '../components/ui/Verdict.svelte';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { loadComparison, rememberedComparison, type ComparisonBase } from '../git/comparison';
  import type { CommitDiffEntry } from '../stores/diffTabs.svelte';

  /** Chooses two revisions; the comparison itself opens as a diff tab (docs/dialog-design.md). */
  let { open = $bindable(false), onopen }: { open?: boolean; onopen: (entry: CommitDiffEntry) => void } = $props();
  const branchOptions = $props.id();
  let from = $state('HEAD');
  let to = $state('');
  let base = $state<ComparisonBase>('tip');
  let loading = $state(false);
  let error = $state('');
  let empty = $state(false);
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
      error = '';
      empty = false;
    });
    return () => { request++; };
  });

  async function compare(event: SubmitEvent) {
    event.preventDefault();
    if (!from.trim() || !to.trim() || loading) return;
    const checkout = checkoutStore.id;
    const current = ++request;
    loading = true;
    error = '';
    empty = false;
    try {
      const entry = await loadComparison(checkout, { from, to, base });
      if (current !== request || checkoutStore.id !== checkout) return;
      if (entry) {
        open = false;
        onopen(entry);
      } else empty = true;
    } catch (cause) {
      if (current === request) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current === request) loading = false;
    }
  }
</script>

<Modal title="Compare revisions" popover={true} size="sm" bind:open {error}>
  <form id="compare-form" class="field-group" onsubmit={compare}>
    <label>From<input bind:value={from} list={branchOptions} placeholder="Branch or full commit ID" spellcheck="false" required oninput={() => empty = false} /></label>
    <label>To<input bind:value={to} list={branchOptions} placeholder="Branch or full commit ID" spellcheck="false" required oninput={() => empty = false} /></label>
    <datalist id={branchOptions}>
      <option value="HEAD"></option>
      {#each checkoutStore.branches as branch (branch)}<option value={branch}></option>{/each}
    </datalist>
    <label>Base
      <select bind:value={base} onchange={() => empty = false}>
        <option value="tip">Compare tips</option>
        <option value="merge-base">Changes since common ancestor</option>
      </select>
    </label>
  </form>
  {#if loading}<Verdict tone="busy">Comparing…</Verdict>
  {:else if empty}<Verdict tone="info">No differences</Verdict>{/if}
  {#snippet footer()}
    <Button type="submit" variant="primary" form="compare-form" disabled={loading || !from.trim() || !to.trim()}>Compare</Button>
  {/snippet}
</Modal>
