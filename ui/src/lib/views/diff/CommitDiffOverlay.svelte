<script lang="ts">
  import { X } from '@lucide/svelte';
  import type { LineInspectionTarget } from '../../types/git';
  import { BranchworkClient } from '../../api/client';
  import DiffViewer from './DiffViewer.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  let { checkoutId, commitId, file, parent, oldPath, onclose, oninspect }: { checkoutId: string; commitId: string; file: string; parent?: string; oldPath?: string; onclose: () => void; oninspect: (target: LineInspectionTarget) => void } = $props();
  let patch = $state('');
  let error = $state('');
  let before = $state<string>();
  $effect(() => {
    const controller = new AbortController();
    patch = '';
    error = '';
    const client = new BranchworkClient(checkoutId);
    before = parent;
    if (!parent) {
      void client.getCommitParents(commitId, false, controller.signal)
        .then(value => { if (!controller.signal.aborted) before = value.parents[0]; })
        .catch(() => {});
    }
    void client.getCommitDiff(commitId, file, { parent, oldPath }, controller.signal)
      .then(value => { if (!controller.signal.aborted) patch = value; })
      .catch(cause => { if (!controller.signal.aborted) error = cause instanceof Error ? cause.message : String(cause); });
    return () => controller.abort();
  });
</script>
<div class="diff-overlay"><header><div><strong>{file}</strong><span>{commitId.slice(0, 7)}</span></div><IconButton label="Close diff" onclick={onclose}><X size={16} /></IconButton></header>{#if error}<p class="modal-error">{error}</p>{/if}<DiffViewer {patch} {file} readonly inspectBefore={Boolean(before)} oninspect={(side, start, end) => {
  const ref = side === 'before' ? before : commitId;
  if (ref) oninspect({ ref, path: side === 'before' ? oldPath ?? file : file, start, end });
}} /></div>
