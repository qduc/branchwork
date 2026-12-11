<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { parseConflictBlocks, resolveConflictBlock } from '../git/conflict-blocks';
  let { open = $bindable(false), path = checkoutStore.selectedFile }: { open?: boolean; path?: string } = $props();
  let text = $state('');
  let blockIndex = $state(0);
  let busy = $state(false);
  let error = $state('');
  const blocks = $derived(parseConflictBlocks(text));
  $effect(() => { if (open && path) void new BranchworkClient(checkoutStore.id).getConflict(path).then(value => text = value.ours ?? '').catch(cause => error = cause.message); });
  function choose(choice: 'ours' | 'theirs' | 'both') { const block = blocks[blockIndex]; if (block) { text = resolveConflictBlock(text, block, choice); blockIndex = Math.min(blockIndex, Math.max(0, blocks.length - 2)); } }
  async function save() { busy = true; try { await new BranchworkClient(checkoutStore.id).runAction('resolve-conflict', { path, token: checkoutStore.status?.tree }, text); open = false; await checkoutStore.refresh(); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { busy = false; } }
</script>
<Modal title="Resolve conflict" subtitle={path} bind:open {busy} {error} size="xl">
  <div class="conflict-layout"><section><header>Base / Ours / Theirs</header><textarea bind:value={text} spellcheck="false"></textarea></section><aside><h3>Conflict {blocks.length ? blockIndex + 1 : 0} of {blocks.length}</h3><Button onclick={() => choose('ours')}>Use ours</Button><Button onclick={() => choose('theirs')}>Use theirs</Button><Button onclick={() => choose('both')}>Use both</Button></aside></div>
  {#snippet footer()}<Button onclick={() => open = false}>Cancel</Button><Button variant="primary" onclick={save} disabled={busy || blocks.length > 0}>Mark resolved</Button>{/snippet}
</Modal>
