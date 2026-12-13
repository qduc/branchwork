<script lang="ts">
  import { openDiffTab, hideDiffTabs, getDiffReviewFile, restoreDiffLocation, type CommitDiffEntry } from './lib/stores/diffTabs.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import WorkspaceView from './lib/views/workspace/WorkspaceView.svelte';
  import CheckoutShell from './lib/views/checkout/CheckoutShell.svelte';
  import ToastViewport from './lib/components/ui/ToastViewport.svelte';
  import RepoSwitcherModal from './lib/modals/RepoSwitcherModal.svelte';
  import BranchPickerModal from './lib/modals/BranchPickerModal.svelte';
  import CreateBranchModal from './lib/modals/CreateBranchModal.svelte';
  import GitOperationModal from './lib/modals/GitOperationModal.svelte';
  import DiscardConfirmModal from './lib/modals/DiscardConfirmModal.svelte';
  import BatchSeriesModal from './lib/modals/BatchSeriesModal.svelte';
  import ConflictEditorModal from './lib/modals/ConflictEditorModal.svelte';
  import InteractiveRebaseModal from './lib/modals/InteractiveRebaseModal.svelte';
  import AutosquashModal from './lib/modals/AutosquashModal.svelte';
  import RewriteCommitModal, { type RewriteOperation } from './lib/modals/RewriteCommitModal.svelte';
  import ResetModal from './lib/modals/ResetModal.svelte';
  import CompareRevisionsModal from './lib/modals/CompareRevisionsModal.svelte';
  import RevisionTreeModal from './lib/modals/RevisionTreeModal.svelte';
  import LineInspectionModal from './lib/modals/LineInspectionModal.svelte';
  import NetworkActionModal from './lib/modals/NetworkActionModal.svelte';
  import StaleTrackingModal from './lib/modals/StaleTrackingModal.svelte';
  import StashPreviewModal from './lib/modals/StashPreviewModal.svelte';
  import BranchCleanupModal from './lib/modals/BranchCleanupModal.svelte';
  import KeyboardShortcutsModal from './lib/modals/KeyboardShortcutsModal.svelte';
  import TagsModal from './lib/modals/TagsModal.svelte';
  import CommitDiffOverlay from './lib/views/diff/CommitDiffOverlay.svelte';
  import { router, type CheckoutView } from './lib/stores/router.svelte';
  import { loadComparison } from './lib/git/comparison';
  import { toasts } from './lib/stores/toast.svelte';
  import { listenNative } from './lib/api/transport';
  import { preferences } from './lib/stores/preferences.svelte';
  import type { LineInspectionTarget } from './lib/types/git';

  function openHistory(id: string, branch?: string) {
    if (router.route.page !== 'checkout') return;
    router.showCommit(router.route.checkoutId, id, branch);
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
  $effect.pre(() => preferences.setLayoutCheckout(currentCheckout));
  const diff = $derived(router.route.page === 'checkout'
    ? (preferences.checkoutState[router.route.checkoutId] as { diffOverlay?: CommitDiffEntry | null } | undefined)?.diffOverlay ?? null
    : null);
  type CheckoutReview = { checkoutId: string; kind: 'discard' } |
    { checkoutId: string; kind: 'conflict'; file: string };
  let checkoutReview = $state.raw<CheckoutReview | null>(null);
  const activeReview = $derived(router.route.page === 'checkout' && checkoutReview?.checkoutId === router.route.checkoutId ? checkoutReview : null);
  function openLineInspection(target: LineInspectionTarget) {
    if (!currentCheckout) return;
    checkoutReview = null;
    dialog = { checkoutId: currentCheckout, action: 'line-inspection', target: '', lineTarget: target };
  }
  function viewFor(value: string): CheckoutView | undefined {
    if (value === 'recovery' || value === 'worktrees' || value === 'backups') return value;
    if (value === 'remote-settings' || value === 'network:remotes') return 'remotes';
    if (value === 'network:incoming' || value === 'network:outgoing') return value.slice('network:'.length) as CheckoutView;
  }
  function dispatch(value: string) {
    navigationIntent++;
    const view = viewFor(value);
    if (view) {
      // Browsing and management happen in checkout views, not dialogs.
      if (router.route.page !== 'checkout') return;
      checkoutReview = null;
      dialog = null;
      router.checkout(router.route.checkoutId, view);
      return;
    }
    if (value === 'discard' || value.startsWith('conflict:')) {
      if (router.route.page !== 'checkout') return;
      const checkoutId = router.route.checkoutId;
      checkoutReview = value === 'discard'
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
    if (command === 'compare' && target) {
      dialog = null;
      void compareWithHead(target);
      return;
    }
    if (command === 'network') {
      dialog = { checkoutId, action: 'network', target };
    } else if (command.startsWith('rewrite-')) {
      dialog = { checkoutId, action: 'rewrite', target, operation: command.slice('rewrite-'.length) };
    } else if (['merge','rebase','cherry-pick','revert','fixup','squash','reword','undo','rename','delete','tag','checkout'].includes(command)) {
      dialog = { checkoutId, action: 'operation', target, operation: command };
    } else {
      const action = ['stashes', 'create-branch', 'reset', 'interactive-rebase', 'autosquash', 'batch-pick', 'stale-tracking', 'tree', 'compare'].includes(command)
        ? command : value;
      dialog = { checkoutId, action, target };
    }
  }
  let diffOpener: HTMLElement | null = null;
  function openDiff(id: string, file: string, parent?: string, oldPath?: string, pin = false) {
    openDiffEntry({ id, file, parent, oldPath }, pin);
  }
  function openDiffEntry(entry: CommitDiffEntry, pin = false) {
    if (router.route.page !== 'checkout') return;
    const { checkoutId } = router.route;
    diffOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openDiffTab(checkoutId, entry, pin);
    router.recordDiff(checkoutId, entry, getDiffReviewFile(checkoutId, entry));
  }
  /** "Compare with HEAD" on a branch, tag or commit opens the comparison tab directly. */
  async function compareWithHead(target: string) {
    const checkoutId = currentCheckout;
    const intent = navigationIntent;
    try {
      const entry = await loadComparison(checkoutId, { from: 'HEAD', to: target, base: 'tip' });
      if (intent !== navigationIntent || currentCheckout !== checkoutId) return;
      if (entry) openDiffEntry(entry);
      else toasts.notify(`HEAD and ${target.length === 40 ? target.slice(0, 12) : target} have no differences.`);
    } catch (cause) {
      if (intent === navigationIntent) toasts.notifyError(cause);
    }
  }
  function restoreDiffOpener() {
    const opener = diffOpener;
    diffOpener = null;
    void tick().then(() => { if (opener?.isConnected && !diff && !open) opener.focus(); });
  }
  function closeDiff(returnToLog = true) {
    restoreDiffOpener();
    if (router.route.page === 'checkout') hideDiffTabs(router.route.checkoutId);
    if (returnToLog) router.returnFromDiff();
  }
  $effect.pre(() => {
    if (!router.traversal) return;
    untrack(() => {
      navigationIntent++;
      dialog = null;
      checkoutReview = null;
      if (!currentCheckout) {
        diffOpener = null;
        return;
      }
      const destination = router.diffDestination;
      if (destination?.checkoutId === currentCheckout) {
        restoreDiffLocation(currentCheckout, destination.entry, destination.file);
      } else if (diff) {
        hideDiffTabs(currentCheckout);
        restoreDiffOpener();
      }
    });
  });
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
<svelte:window onmousedown={(event) => {
  if (event.button === 3 || event.button === 4) event.preventDefault();
}} onmouseup={(event) => {
  if (event.button !== 3 && event.button !== 4) return;
  event.preventDefault();
  if (open || activeReview || document.querySelector('[data-local-dialog] [role=dialog]')) return;
  if (event.button === 3) router.back();
  else router.forward();
}} onkeydown={(event) => {
  if (event.defaultPrevented || event.isComposing) return;
  const localDialog = document.querySelector('[data-local-dialog] [role=dialog]');
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    if (open || activeReview || localDialog || event.repeat) return;
    if (event.key === 'ArrowLeft') router.back();
    else router.forward();
    return;
  }
  if (localDialog) return;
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
{#if router.route.page === 'workspace'}<WorkspaceView onswitch={() => dispatch('repo-switcher')} begincheckout={beginWorkspaceCheckout} />{:else}<CheckoutShell covered={!!diff} checkoutId={router.route.checkoutId} initialView={router.route.initialView} onaction={dispatch} ondiff={openDiff} />{/if}
{#if activeReview}
  {@const review = activeReview}
  {@const close = () => { if (checkoutReview === review) checkoutReview = null; }}
  {#key review}
    {#if review.kind === 'discard'}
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
  {#if action === 'rewrite'}<RewriteCommitModal bind:open={() => true, setOpen} operation={operation as RewriteOperation} {target} />{/if}
  {#if action === 'reset'}<ResetModal bind:open={() => true, setOpen} target={target} />{/if}
  {#if action === 'compare'}<CompareRevisionsModal bind:open={() => true, setOpen} onopen={(entry) => { if (dialog === session || !dialog) openDiffEntry(entry); }} />{/if}
  {#if action === 'tree' && currentCheckout}<RevisionTreeModal bind:open={() => true, setOpen} checkoutId={currentCheckout} initialRef={target || 'HEAD'} oninspect={(target) => { if (dialog === session) openLineInspection(target); }} />{/if}
  {#if action === 'line-inspection' && currentCheckout && lineTarget}
    {#key lineTarget}<LineInspectionModal bind:open={() => true, setOpen} checkoutId={currentCheckout} target={lineTarget} oncommit={(id) => { if (dialog === session) { dialog = null; closeDiff(false); openHistory(id, id); } }} />{/key}
  {/if}
  {#if action === 'network'}<NetworkActionModal initialAction={target === 'push' || target === 'pull' ? target : undefined} onpull={() => navigate('network:pull')} bind:open={() => true, setOpen} onsettings={() => navigate('remote-settings')} />{/if}
  {#if action === 'stale-tracking'}<StaleTrackingModal bind:open={() => true, setOpen} initialRemote={target || 'origin'} />{/if}
  {#if action === 'stashes'}<StashPreviewModal bind:open={() => true, setOpen} initial={target || undefined} />{/if}
  {#if action === 'tags'}<TagsModal onaction={navigate} bind:open={() => true, setOpen} onopencommit={viewCommit} oncreate={() => navigate('tag')} />{/if}
  {#if action === 'cleanup'}<BranchCleanupModal bind:open={() => true, setOpen} />{/if}
  {#if action === 'shortcuts'}<KeyboardShortcutsModal bind:open={() => true, setOpen} />{/if}
{/each}
{#if router.route.page === 'checkout' && diff}
  <CommitDiffOverlay checkoutId={router.route.checkoutId} commitId={diff.id} file={diff.file} parent={diff.parent} oldPath={diff.oldPath}
    base={diff.base} labels={diff.labels}
    onclose={closeDiff} oninspect={openLineInspection}
    onlocationchange={(entry, file) => router.recordDiff(currentCheckout, entry, file)}
    canBack={router.canBack} canForward={router.canForward} onback={() => router.back()} onforward={() => router.forward()} />
{/if}
<ToastViewport />
