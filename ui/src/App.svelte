<script lang="ts">
  import { onMount } from 'svelte';
  import WorkspaceView from './lib/views/workspace/WorkspaceView.svelte';
  import CheckoutShell from './lib/views/checkout/CheckoutShell.svelte';
  import ToastViewport from './lib/components/ui/ToastViewport.svelte';
  import RepoSwitcherModal from './lib/modals/RepoSwitcherModal.svelte';
  import BranchPickerModal from './lib/modals/BranchPickerModal.svelte';
  import CreateBranchModal from './lib/modals/CreateBranchModal.svelte';
  import GitOperationModal from './lib/modals/GitOperationModal.svelte';
  import RecoveryModal from './lib/modals/RecoveryModal.svelte';
  import AmendCommitModal from './lib/modals/AmendCommitModal.svelte';
  import DiscardConfirmModal from './lib/modals/DiscardConfirmModal.svelte';
  import FilePatchExportModal from './lib/modals/FilePatchExportModal.svelte';
  import BatchSeriesModal from './lib/modals/BatchSeriesModal.svelte';
  import ConflictEditorModal from './lib/modals/ConflictEditorModal.svelte';
  import InteractiveRebaseModal from './lib/modals/InteractiveRebaseModal.svelte';
  import AutosquashModal from './lib/modals/AutosquashModal.svelte';
  import QuickRewriteModal from './lib/modals/QuickRewriteModal.svelte';
  import ResetModal from './lib/modals/ResetModal.svelte';
  import HistoryBackupsModal from './lib/modals/HistoryBackupsModal.svelte';
  import CompareRevisionsModal from './lib/modals/CompareRevisionsModal.svelte';
  import BranchDivergenceModal from './lib/modals/BranchDivergenceModal.svelte';
  import RevisionTreeModal from './lib/modals/RevisionTreeModal.svelte';
  import LineInspectionModal from './lib/modals/LineInspectionModal.svelte';
  import FolderFilterModal from './lib/modals/FolderFilterModal.svelte';
  import NetworkActionModal from './lib/modals/NetworkActionModal.svelte';
  import RemoteSettingsModal from './lib/modals/RemoteSettingsModal.svelte';
  import StaleTrackingModal from './lib/modals/StaleTrackingModal.svelte';
  import StashPreviewModal from './lib/modals/StashPreviewModal.svelte';
  import WorktreesModal from './lib/modals/WorktreesModal.svelte';
  import BranchCleanupModal from './lib/modals/BranchCleanupModal.svelte';
  import KeyboardShortcutsModal from './lib/modals/KeyboardShortcutsModal.svelte';
  import WorkflowModal from './lib/modals/WorkflowModal.svelte';
  import CommitDiffOverlay from './lib/views/diff/CommitDiffOverlay.svelte';
  import { router } from './lib/stores/router.svelte';
  import { listenNative } from './lib/api/transport';
  import { preferences } from './lib/stores/preferences.svelte';

  let action = $state('');
  let open = $state(false);
  let diff = $state<{ id: string; file: string } | null>(null);
  let conflict = $state<{ checkoutId: string; file: string } | null>(null);
  let networkView = $state('sync');
  let operation = $state('merge');
  function dispatch(value: string) {
    if (value.startsWith('conflict:')) {
      if (router.route.page !== 'checkout') return;
      conflict = { checkoutId: router.route.checkoutId, file: value.slice('conflict:'.length) };
      action = 'conflict';
      open = true;
      return;
    }
    if (value.startsWith('diff:')) {
      const [, id, ...fileParts] = value.split(':');
      diff = { id, file: fileParts.join(':') };
      if (router.route.page === 'checkout') preferences.rememberCheckout(router.route.checkoutId, { diffOverlay: diff });
      return;
    }
    if (value.startsWith('network:')) { networkView = value.slice(8); action = 'network'; }
    else if (['merge','rebase','cherry-pick','revert','fixup','squash','reword','undo','rename','delete','tag','checkout'].includes(value)) { operation = value; action = 'operation'; }
    else action = value;
    open = true;
  }
  function closeDiff() {
    if (router.route.page === 'checkout') preferences.rememberCheckout(router.route.checkoutId, { diffOverlay: null });
    diff = null;
  }
  $effect(() => {
    if (router.route.page === 'checkout') {
      diff = (preferences.checkoutState[router.route.checkoutId] as { diffOverlay?: { id: string; file: string } | null } | undefined)?.diffOverlay ?? null;
    }
  });
  onMount(() => {
    const removeKey = () => undefined;
    const removeOpen = listenNative('branchwork://open-repository', payload => { if (typeof payload === 'string') router.checkout(payload); });
    const removeSwitch = listenNative('branchwork://switch-repository', payload => { if (typeof payload === 'string') router.checkout(payload); else dispatch('repo-switcher'); });
    return () => { removeKey(); void removeOpen?.then(remove => remove()); void removeSwitch?.then(remove => remove()); };
  });
</script>
<svelte:window onkeydown={(event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); dispatch('repo-switcher'); }
  if (event.key === '?') { event.preventDefault(); dispatch('shortcuts'); }
  if (event.key === 'Escape' && diff) closeDiff();
}} />
{#if router.route.page === 'workspace'}<WorkspaceView onswitch={() => dispatch('repo-switcher')} />{:else}<CheckoutShell checkoutId={router.route.checkoutId} initialView={router.route.initialView} onaction={dispatch} />{/if}
{#if open && action === 'repo-switcher'}<RepoSwitcherModal bind:open />{/if}
{#if open && action === 'branch-picker'}<BranchPickerModal bind:open oncreate={() => { action = 'create-branch'; open = true; }} />{/if}
{#if open && action === 'create-branch'}<CreateBranchModal bind:open />{/if}
{#if open && action === 'operation'}<GitOperationModal bind:open {operation} title={operation[0]?.toUpperCase() + operation.slice(1)} />{/if}
{#if open && action === 'recovery'}<RecoveryModal bind:open onconflict={(file) => dispatch(`conflict:${file}`)} />{/if}
{#if open && (action === 'amend' || action === 'staged-review')}<AmendCommitModal bind:open />{/if}
{#if open && action === 'discard'}<DiscardConfirmModal bind:open />{/if}
{#if open && action === 'file-patch'}<FilePatchExportModal bind:open />{/if}
{#if open && action === 'batch'}<BatchSeriesModal bind:open />{/if}
{#if open && action === 'conflict' && conflict && router.route.page === 'checkout' && router.route.checkoutId === conflict.checkoutId}
  {#key conflict}<ConflictEditorModal bind:open checkoutId={conflict.checkoutId} file={conflict.file} />{/key}
{/if}
{#if open && action === 'interactive-rebase'}<InteractiveRebaseModal bind:open />{/if}
{#if open && action === 'autosquash'}<AutosquashModal bind:open />{/if}
{#if open && (action === 'quick-rewrite' || action === 'commit-actions')}<QuickRewriteModal bind:open />{/if}
{#if open && action === 'reset'}<ResetModal bind:open />{/if}
{#if open && action === 'backups'}<HistoryBackupsModal bind:open />{/if}
{#if open && action === 'compare'}<CompareRevisionsModal bind:open />{/if}
{#if open && action === 'divergence'}<BranchDivergenceModal bind:open />{/if}
{#if open && action === 'tree'}<RevisionTreeModal bind:open />{/if}
{#if open && action === 'line-inspection'}<LineInspectionModal bind:open />{/if}
{#if open && action === 'folder-filter'}<FolderFilterModal bind:open />{/if}
{#if open && action === 'network'}<NetworkActionModal bind:open view={networkView} />{/if}
{#if open && action === 'remote-settings'}<RemoteSettingsModal bind:open />{/if}
{#if open && action === 'stale-tracking'}<StaleTrackingModal bind:open />{/if}
{#if open && action === 'stashes'}<StashPreviewModal bind:open />{/if}
{#if open && action === 'tags'}<WorkflowModal bind:open kind="tags" title="Tags" />{/if}
{#if open && action === 'worktrees'}<WorktreesModal bind:open />{/if}
{#if open && action === 'cleanup'}<BranchCleanupModal bind:open />{/if}
{#if open && action === 'shortcuts'}<KeyboardShortcutsModal bind:open />{/if}
{#if diff}<CommitDiffOverlay commitId={diff.id} file={diff.file} onclose={closeDiff} />{/if}
<ToastViewport />
