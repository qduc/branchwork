<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  let { open = $bindable(false), message = 'Local changes or an operation prevents switching branches.' }: { open?: boolean; message?: string } = $props();
</script>
<Modal bind:open title="Cannot switch branch" size="sm"><p>{message}</p>{#snippet footer()}<Button variant="primary" onclick={() => open = false}>OK</Button>{/snippet}</Modal>
