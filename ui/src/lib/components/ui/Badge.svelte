<script lang="ts">
  import type { Snippet } from 'svelte';
  let { tone = 'neutral', children }: { tone?: 'neutral' | 'accent' | 'good' | 'attention' | 'danger'; children: Snippet } = $props();
</script>
<span class="badge {tone}">{@render children()}</span>
