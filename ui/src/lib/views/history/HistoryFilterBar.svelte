<script lang="ts">
  import Button from '../../components/ui/Button.svelte';
  let { value = $bindable({}), onapply }: { value?: Record<string, string>; onapply: (filters: Record<string, string>) => void } = $props();
</script>
<form class="history-filters" onsubmit={(event) => { event.preventDefault(); onapply(value); }}>
  <label>Author<input bind:value={value.author} /></label><label>Since<input type="date" bind:value={value.since} /></label><label>Until<input type="date" bind:value={value.until} /></label><label>Branch<select bind:value={value.branch}><option value="">All branches</option></select></label>
  <Button type="submit" variant="primary" size="sm">Apply</Button><Button type="button" size="sm" onclick={() => { value = {}; onapply({}); }}>Clear</Button>
</form>
