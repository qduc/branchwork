<script lang="ts">import GitOperationModal from './GitOperationModal.svelte'; let { open = $bindable(false), operation = 'fixup' }: { open?: boolean; operation?: string } = $props();</script>
<GitOperationModal bind:open {operation} title="Quick rewrite" />
