<script lang="ts">
  let { path, shared }: { path: string; shared?: string } = $props();
</script>

<span class="repository-path" class:distinct={shared !== undefined} title={path}>
  {#if shared && shared.length > 1}
    <span class="sr-only">{path}</span><span aria-hidden="true">…{path.slice(shared.length - 1)}</span>
  {:else}
    {path}
  {/if}
</span>

<style>
  .repository-path {
    grid-column: 1 / -1;
    min-width: 0;
    color: var(--color-muted);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .distinct { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
