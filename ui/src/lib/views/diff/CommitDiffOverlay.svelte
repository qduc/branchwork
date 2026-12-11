<script lang="ts">
  import { X } from '@lucide/svelte';
  import { BranchworkClient } from '../../api/client';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import DiffViewer from './DiffViewer.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  let { commitId, file, onclose }: { commitId: string; file: string; onclose: () => void } = $props();
  let patch = $state('');
  let error = $state('');
  $effect(() => { patch = ''; error = ''; void new BranchworkClient(checkoutStore.id).getCommitDiff(commitId, file).then(value => patch = value).catch(cause => error = cause.message); });
</script>
<div class="diff-overlay"><header><div><strong>{file}</strong><span>{commitId.slice(0, 7)}</span></div><IconButton label="Close diff" onclick={onclose}><X size={16} /></IconButton></header>{#if error}<p class="modal-error">{error}</p>{/if}<DiffViewer {patch} {file} readonly /></div>
