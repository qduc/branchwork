<script lang="ts">import WorkflowModal from './WorkflowModal.svelte'; let { open = $bindable(false) }: { open?: boolean } = $props();</script>
<WorkflowModal bind:open kind="folder-filter" title="Filter by folder" size="sm" />
