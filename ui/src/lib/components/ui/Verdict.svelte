<script lang="ts">
  import { CircleCheck, CircleMinus, CircleX, LoaderCircle, TriangleAlert } from '@lucide/svelte';
  import type { Snippet } from 'svelte';

  // The one line a review dialog leads with: what will happen, or what blocks it.
  // The icon is decorative; the text alone carries the meaning (DESIGN.md §7).
  type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'busy';
  let { tone, children, detail, note }: { tone: Tone; children: Snippet; detail?: Snippet; note?: string } = $props();
  const Icon = $derived({ ok: CircleCheck, warn: TriangleAlert, danger: CircleX, info: CircleMinus, busy: LoaderCircle }[tone]);
</script>

<div class="verdict {tone}" role="status">
  <Icon size={16} aria-hidden="true" class={tone === 'busy' ? 'spinning' : undefined} />
  <strong>{@render children()}</strong>
  {#if detail}<p>{@render detail()}</p>{:else if note}<p>{note}</p>{/if}
</div>

<style>
  .verdict { display: grid; grid-template-columns: 16px 1fr; column-gap: 10px; row-gap: 3px; align-items: center; }
  .verdict :global(svg) { align-self: start; margin-top: 1px; }
  strong { font-weight: 600; line-height: 1.4; min-width: 0; overflow-wrap: anywhere; }
  p { grid-column: 2; color: var(--color-muted); font-size: 12px; line-height: 1.45; }
  .ok :global(svg) { color: var(--color-green); }
  .warn :global(svg) { color: var(--color-amber); }
  .danger :global(svg) { color: var(--color-red); }
  .info :global(svg), .busy :global(svg) { color: var(--color-dim); }
</style>
