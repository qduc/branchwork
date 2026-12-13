<script lang="ts">
  import { onMount } from 'svelte';
  import Button from '../../components/ui/Button.svelte';
  let { value, branches, onapply, oncancel }: {
    value: Record<string, string>;
    branches: string[];
    onapply: (filters: Record<string, string>) => void;
    oncancel: () => void;
  } = $props();
  let author: HTMLInputElement;
  onMount(() => author.focus());
  let draft = $state<Record<string, string>>({});
  $effect(() => { draft = { branch: '', merges: '', ...value }; });
</script>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape bubbles from the controls in this form only) -->
<form class="history-filters" onsubmit={(event) => { event.preventDefault(); onapply({ ...draft }); }}
  onkeydown={event => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    oncancel();
  }}>
  <label>Author<input bind:this={author} bind:value={draft.author} placeholder="Name or email" /></label>
  <label>Path<input bind:value={draft.path} placeholder="File or folder" /></label>
  <label>Branch
    <select bind:value={draft.branch}>
      <option value="">All branches</option>
      {#if draft.branch && !branches.includes(draft.branch)}<option value={draft.branch}>{draft.branch}</option>{/if}
      {#each branches as branch}<option value={branch}>{branch}</option>{/each}
    </select>
  </label>
  <label>Since<input type="date" bind:value={draft.since} /></label>
  <label>Until<input type="date" bind:value={draft.until} /></label>
  <label>Merges
    <select bind:value={draft.merges}>
      <option value="">Include merges</option>
      <option value="only">Merges only</option>
      <option value="exclude">Exclude merges</option>
    </select>
  </label>
  <div class="filter-actions">
    <label><input type="checkbox" checked={draft.firstParent === '1'} onchange={(event) => draft.firstParent = event.currentTarget.checked ? '1' : ''} /> First parent only</label>
    <div class="filter-buttons">
      <Button type="button" size="sm" onclick={() => onapply({})}>Clear</Button>
      <Button size="sm" variant="ghost" onclick={oncancel}>Cancel</Button>
      <Button type="submit" variant="primary" size="sm">Apply</Button>
    </div>
  </div>
</form>
<style>
  .history-filters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); flex: none; }
  .history-filters label { min-width: 0; }
  .history-filters label :is(input:not([type=checkbox]), select) { width: 100%; min-width: 0; }
  .filter-actions, .filter-actions label, .filter-buttons { display: flex; align-items: center; gap: 6px; }
  .filter-actions { grid-column: 1 / -1; flex-wrap: wrap; }
  .filter-buttons { margin-left: auto; flex-wrap: wrap; justify-content: flex-end; }
  @container log (max-width: 480px) {
    .history-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
</style>
