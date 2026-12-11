<script lang="ts">
  import { onDestroy } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { workspaceStore } from '../stores/workspace.svelte';
  let { open = $bindable(false), begincheckout }: { open?: boolean; begincheckout: () => (id: string) => void } = $props();
  let destination = $state('');
  let busy = $state(false);
  let error = $state('');
  let live = true;
  onDestroy(() => { live = false; });
  async function submit() {
    const finish = begincheckout();
    busy = true; error = '';
    try {
      const result = await workspaceStore.action('sample', destination) as unknown as { id: string };
      if (live) { open = false; finish(result.id); }
    }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal id="sample-dialog" title="Try a sample repository" subtitle="A local repository with example history and changes" bind:open {busy} {error}>
  <p>Explore two commits, a branch, and a working-tree change in a new folder. The sample uses its own Git identity for practice commits.</p>
  <label>New sample folder<input bind:value={destination} placeholder="/path/to/branchwork-sample" required /></label>
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button><Button variant="primary" disabled={busy || !destination} onclick={submit}>Create sample</Button>{/snippet}
</Modal>
