<script lang="ts">
  import { ChevronLeft, ChevronRight } from '@lucide/svelte';
  import IconButton from './IconButton.svelte';
  interface Props { page: number; pages?: number; status?: string; previous?: boolean; next?: boolean; onprevious?: () => void; onnext?: () => void; onpage?: (page: number) => void; }
  let { page, pages, status, previous = false, next = false, onprevious, onnext, onpage }: Props = $props();
  let pageInput = $state('');
  $effect(() => { pageInput = String(page); });
</script>
<div class="pagination">
  <span class="pagination-status">{status ?? (pages ? `Page ${page} of ${pages}` : `Page ${page}`)}</span>
  <IconButton label="Previous page" size="sm" disabled={!previous} onclick={onprevious}><ChevronLeft size={14} /></IconButton>
  {#if onpage}<form onsubmit={(event) => { event.preventDefault(); onpage?.(Number(pageInput)); }}><label>Page <input aria-label="Page" type="number" min="1" bind:value={pageInput} /></label></form>{/if}
  <IconButton label="Next page" size="sm" disabled={!next} onclick={onnext}><ChevronRight size={14} /></IconButton>
</div>
