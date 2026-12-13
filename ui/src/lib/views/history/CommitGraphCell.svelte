<script lang="ts">
  import type { CommitGraph } from '../../git/graph';
  let { graph, index }: { graph: CommitGraph; index: number } = $props();
  const row = $derived(graph.rows[index]);
</script>
<svg class="commit-graph" width={graph.width} height={graph.rowHeight} aria-hidden="true">
  {#each row.paths as { from, to, color }}
    {@const middle = (from.y + to.y) / 2}
    <path d={`M ${from.x} ${from.y} C ${from.x} ${middle}, ${to.x} ${middle}, ${to.x} ${to.y}`} class={`lane-${color + 1}`} />
  {/each}
  <circle cx={row.lane} cy={graph.rowHeight / 2} r="3.5" class={`lane-${row.color + 1}`} class:isolated={!row.paths.length} />
</svg>
<style>
  /* A filtered list can have no visible parent edges. Avoid implying that
     these isolated commits belong to a succession of different branches. */
  circle.isolated { stroke: var(--color-muted); }
</style>
