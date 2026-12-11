<script lang="ts">
  import type { CommitGraph } from '../../git/graph';
  let { graph, index }: { graph: CommitGraph; index: number } = $props();
  const node = $derived(graph.nodes[index]);
  const paths = $derived(graph.paths.filter(path => path.from.id === node?.id));
</script>
<svg class="commit-graph" viewBox={`0 0 ${Math.max(64, graph.width * 14 + 8)} ${graph.rowHeight}`} aria-hidden="true">
  {#each paths as path}<path d={`M ${path.from.x * 14 + 7} 18 C ${path.from.x * 14 + 7} 27, ${path.to.x * 14 + 7} 27, ${path.to.x * 14 + 7} 36`} class={`lane-${path.color + 1}`} />{/each}
  {#if node}<circle cx={node.x * 14 + 7} cy="18" r="4" class={`lane-${node.color + 1}`} />{/if}
</svg>
