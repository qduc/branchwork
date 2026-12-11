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
  import NetworkActionModal from './lib/modals/NetworkActionModal.svelte';
  import RemoteSettingsModal from './lib/modals/RemoteSettingsModal.svelte';
  import StaleTrackingModal from './lib/modals/StaleTrackingModal.svelte';
  import StashPreviewModal from './lib/modals/StashPreviewModal.svelte';
  import WorktreesModal from './lib/modals/WorktreesModal.svelte';
  import BranchCleanupModal from './lib/modals/BranchCleanupModal.svelte';
  import KeyboardShortcutsModal from './lib/modals/KeyboardShortcutsModal.svelte';
  import TagsModal from './lib/modals/TagsModal.svelte';
  import CommitDiffOverlay from './lib/views/diff/CommitDiffOverlay.svelte';
  import { router } from './lib/stores/router.svelte';
  import { listenNative } from './lib/api/transport';
  import { preferences } from './lib/stores/preferences.svelte';
  import type { LineInspectionTarget } from './lib/types/git';

  let historyTarget = $state<{ checkoutId: string; id: string; branch?: string } | null>(null);
  function openHistory(id: string, branch?: string) {
    if (router.route.page !== 'checkout') return;
    historyTarget = { checkoutId: router.route.checkoutId, id, branch };
  }
  type Dialog = { checkoutId: string; action: string; target: string; operation?: string; lineTarget?: LineInspectionTarget };
  let dialog = $state.raw<Dialog | null>(null);
  let navigationIntent = 0;
  const open = $derived(dialog !== null);
  const currentCheckout = $derived(router.route.page === 'checkout' ? router.route.checkoutId : '');
  $effect.pre(() => {
    if (dialog && dialog.checkoutId !== currentCheckout) dialog = null;
  });
  function setDialogOpen(session: Dialog, next: boolean) {
    if (next || dialog !== session) return;
    // A dialog can close and open its successor in the same event.
    queueMicrotask(() => { if (dialog === session) dialog = null; });
  }
  function beginWorkspaceCheckout() {
    const request = ++navigationIntent;
    const route = router.route;
    return (id: string) => {
      if (navigationIntent === request && router.route === route && !dialog) router.checkout(id);
    };
  }
  type CommitDiff = { id: string; file: string; parent?: string; oldPath?: string };
  const diff = $derived(router.route.page === 'checkout'
    ? (preferences.checkoutState[router.route.checkoutId] as { diffOverlay?: CommitDiff | null } | undefined)?.diffOverlay ?? null
    : null);
  type CheckoutReview = { checkoutId: string; kind: 'recovery' | 'amend' | 'discard' } |
    { checkoutId: string; kind: 'conflict'; file: string };
  let checkoutReview = $state.raw<CheckoutReview | null>(null);
  const activeReview = $derived(router.route.page === 'checkout' && checkoutReview?.checkoutId === router.route.checkoutId ? checkoutReview : null);
  function openLineInspection(target: LineInspectionTarget) {
    if (!currentCheckout) return;
    checkoutReview = null;
    dialog = { checkoutId: currentCheckout, action: 'line-inspection', target: '', lineTarget: target };
  }
  function dispatch(value: string) {
    navigationIntent++;
    if (value === 'recovery' || value === 'amend' || value === 'discard' || value.startsWith('conflict:')) {
      if (router.route.page !== 'checkout') return;
      const checkoutId = router.route.checkoutId;
      checkoutReview = value === 'recovery' || value === 'amend' || value === 'discard'
        ? { checkoutId, kind: value }
        : { checkoutId, kind: 'conflict', file: value.slice('conflict:'.length) };
      dialog = null;
      return;
    }
    checkoutReview = null;
    const [command, ...parts] = value.split(':');
    const target = parts.join(':');
    if (command === 'show-commit') {
      dialog = null;
      openHistory(target, target);
      return;
    }
    const checkoutId = currentCheckout;
    if (command === 'network') {
      const action = target === 'remotes' ? 'remote-settings'
        : target === 'incoming' || target === 'outgoing' ? 'divergence' : 'network';
      dialog = { checkoutId, action, target };
    } else if (['merge','rebase','cherry-pick','revert','fixup','squash','reword','undo','rename','delete','tag','checkout'].includes(command)) {
      dialog = { checkoutId, action: 'operation', target, operation: command };
    } else {
      const action = ['create-branch', 'reset', 'interactive-rebase', 'autosquash', 'batch-pick', 'stale-tracking', 'tree'].includes(command)
        ? command : value;
      dialog = { checkoutId, action, target };
    }
  }
  function openDiff(id: string, file: string, parent?: string, oldPath?: string) {
    if (router.route.page !== 'checkout') return;
    preferences.rememberCheckout(router.route.checkoutId, { diffOverlay: { id, file, parent, oldPath } });
  }
  function closeDiff() {
    if (router.route.page === 'checkout') preferences.rememberCheckout(router.route.checkoutId, { diffOverlay: null });
  }
  $effect(() => {
    if (checkoutReview && !activeReview) checkoutReview = null;
  });
  onMount(() => {
    const removeKey = () => undefined;
    const removeOpen = listenNative('branchwork://open-repository', payload => { if (typeof payload === 'string') router.checkout(payload); });
    const removeSwitch = listenNative('branchwork://switch-repository', payload => { if (typeof payload === 'string') router.checkout(payload); else dispatch('repo-switcher'); });
    return () => { removeKey(); void removeOpen?.then(remove => remove()); void removeSwitch?.then(remove => remove()); };
  });
</script>
<svelte:window onkeydown={(event) => {
  if (event.defaultPrevented || event.isComposing) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    dispatch('repo-switcher');
    return;
  }
  if (event.key === 'Escape' && diff && !open && !activeReview) { closeDiff(); return; }
  const target = event.target;
  if (open || activeReview || event.ctrlKey || event.metaKey || event.altKey ||
      (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"]')))) return;
  if (event.key === '?') {
    event.preventDefault();
    dispatch('shortcuts');
  }
  if (event.key === '/' && !diff) {
    const search = document.querySelector<HTMLInputElement>('input[aria-keyshortcuts="/"]');
    if (search) { event.preventDefault(); search.focus(); }
  }
}} />
{#if router.route.page === 'workspace'}<WorkspaceView onswitch={() => dispatch('repo-switcher')} begincheckout={beginWorkspaceCheckout} />{:else}<CheckoutShell checkoutId={router.route.checkoutId} initialView={router.route.initialView} onaction={dispatch} ondiff={openDiff} historyTarget={historyTarget?.checkoutId === router.route.checkoutId ? historyTarget : null} onlocated={() => historyTarget = null} />{/if}
{#if activeReview}
  {@const review = activeReview}
  {@const close = () => { if (checkoutReview === review) checkoutReview = null; }}
  {#key review}
    {#if review.kind === 'recovery'}
      <RecoveryModal checkout={review.checkoutId} onclose={close} onconflict={(file) => dispatch(`conflict:${file}`)} />
    {:else if review.kind === 'amend'}
      <AmendCommitModal checkout={review.checkoutId} onclose={close} />
    {:else if review.kind === 'discard'}
      <DiscardConfirmModal checkout={review.checkoutId} onclose={close} />
    {:else if review.kind === 'conflict'}
      <ConflictEditorModal checkoutId={review.checkoutId} file={review.file} onclose={close} />
    {/if}
  {/key}
{/if}
{#each dialog ? [dialog] : [] as session (session)}
  {@const { action, target, lineTarget } = session}
  {@const operation = session.operation ?? ''}
  {@const setOpen = (next: boolean) => setDialogOpen(session, next)}
  {@const navigate = (value: string) => { if (dialog === session) dispatch(value); }}
  {@const viewCommit = (id: string, branch?: string) => { if (dialog === session) openHistory(id, branch); }}
  {@const chooseCheckout = (id: string) => {
    if (dialog === session && currentCheckout === session.checkoutId) router.checkout(id);
  }}
  {#if action === 'repo-switcher'}<RepoSwitcherModal bind:open={() => true, setOpen} oncheckout={chooseCheckout} />{/if}
  {#if action === 'branch-picker'}<BranchPickerModal bind:open={() => true, setOpen} onaction={navigate} oncreate={() => { navigate('create-branch'); }} />{/if}
  {#if action === 'create-branch'}<CreateBranchModal bind:open={() => true, setOpen} at={target || undefined} />{/if}
  {#if action === 'operation'}<GitOperationModal bind:open={() => true, setOpen} {operation} target={target} title={operation[0]?.toUpperCase() + operation.slice(1)} />{/if}
  {#if (action === 'batch' || action === 'batch-pick')}<BatchSeriesModal bind:open={() => true, setOpen} target={target} initialOperation={action === 'batch-pick' ? 'cherry-pick-to-branch' : undefined} />{/if}
  {#if action === 'interactive-rebase'}<InteractiveRebaseModal bind:open={() => true, setOpen} target={target} />{/if}
  {#if action === 'autosquash'}<AutosquashModal bind:open={() => true, setOpen} target={target} />{/if}
  {#if (action === 'quick-rewrite' || action === 'commit-actions')}<QuickRewriteModal bind:open={() => true, setOpen} onaction={navigate} />{/if}
  {#if action === 'reset'}<ResetModal bind:open={() => true, setOpen} target={target} />{/if}
  {#if action === 'backups'}<HistoryBackupsModal bind:open={() => true, setOpen} onrestore={(id) => navigate(`reset:${id}`)} onopencommit={(id) => viewCommit(id, id)} />{/if}
  {#if action === 'compare'}<CompareRevisionsModal bind:open={() => true, setOpen} />{/if}
  {#if action === 'divergence'}<BranchDivergenceModal bind:open={() => true, setOpen} initialSide={target === 'incoming' ? 'right' : 'left'} oncommit={viewCommit} onsync={() => navigate('network:sync')} onsettings={() => navigate('remote-settings')} />{/if}
  {#if action === 'tree' && currentCheckout}<RevisionTreeModal bind:open={() => true, setOpen} checkoutId={currentCheckout} initialRef={target || 'HEAD'} oninspect={(target) => { if (dialog === session) openLineInspection(target); }} />{/if}
  {#if action === 'line-inspection' && currentCheckout && lineTarget}
    {#key lineTarget}<LineInspectionModal bind:open={() => true, setOpen} checkoutId={currentCheckout} target={lineTarget} oncommit={(id) => { if (dialog === session) { dialog = null; closeDiff(); openHistory(id, id); } }} />{/key}
  {/if}
  {#if action === 'network'}<NetworkActionModal bind:open={() => true, setOpen} onsettings={() => navigate('remote-settings')} />{/if}
  {#if action === 'remote-settings'}<RemoteSettingsModal bind:open={() => true, setOpen} onstale={(remote) => navigate(`stale-tracking:${remote}`)} />{/if}
  {#if action === 'stale-tracking'}<StaleTrackingModal bind:open={() => true, setOpen} initialRemote={target || 'origin'} />{/if}
  {#if action === 'stashes'}<StashPreviewModal bind:open={() => true, setOpen} />{/if}
  {#if action === 'tags'}<TagsModal bind:open={() => true, setOpen} onopencommit={viewCommit} oncreate={() => navigate('tag')} />{/if}
  {#if action === 'worktrees'}<WorktreesModal bind:open={() => true, setOpen} oncheckout={chooseCheckout} />{/if}
  {#if action === 'cleanup'}<BranchCleanupModal bind:open={() => true, setOpen} />{/if}
  {#if action === 'shortcuts'}<KeyboardShortcutsModal bind:open={() => true, setOpen} />{/if}
{/each}
{#if router.route.page === 'checkout' && diff}<CommitDiffOverlay checkoutId={router.route.checkoutId} commitId={diff.id} file={diff.file} parent={diff.parent} oldPath={diff.oldPath} onclose={closeDiff} oninspect={openLineInspection} />{/if}
<ToastViewport />
