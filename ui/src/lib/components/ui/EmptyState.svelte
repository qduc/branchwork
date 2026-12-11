<script lang="ts">
  import type { Snippet } from 'svelte';
  let { title, description, action }: { title: string; description?: string; action?: Snippet } = $props();
</script>
<div class="empty-state"><h3>{title}</h3>{#if description}<p>{description}</p>{/if}{#if action}<div class="empty-action">{@render action()}</div>{/if}</div>
