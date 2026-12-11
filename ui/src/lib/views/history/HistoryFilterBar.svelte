<script lang="ts">
  import Button from '../../components/ui/Button.svelte';
  let { value, branches, onapply }: { value: Record<string, string>; branches: string[]; onapply: (filters: Record<string, string>) => void } = $props();
  let draft = $state<Record<string, string>>({});
  $effect(() => { draft = { ...value }; });
</script>
<form class="history-filters" onsubmit={(event) => { event.preventDefault(); onapply({ ...draft }); }}>
  <label>Author<input bind:value={draft.author} /></label><label>Since<input type="date" bind:value={draft.since} /></label><label>Until<input type="date" bind:value={draft.until} /></label><label>Branch<select bind:value={draft.branch}><option value="">All branches</option>{#if draft.branch && !branches.includes(draft.branch)}<option value={draft.branch}>{draft.branch}</option>{/if}{#each branches as branch}<option value={branch}>{branch}</option>{/each}</select></label>
  <label>Path<input bind:value={draft.path} /></label><label>Merges<select bind:value={draft.merges}><option value="">Include merges</option><option value="only">Merges only</option><option value="exclude">Exclude merges</option></select></label><label><input type="checkbox" checked={draft.firstParent === '1'} onchange={(event) => draft.firstParent = event.currentTarget.checked ? '1' : ''} /> First parent only</label>
  <Button type="submit" variant="primary" size="sm">Apply</Button><Button type="button" size="sm" onclick={() => { draft = {}; onapply({}); }}>Clear</Button>
</form>
