<script lang="ts">
  import { activeDiff, hideDiffTabs, getDiffReviewFile, restoreDiffLocation, type OpenCommitDiff } from './lib/stores/diffTabs.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import WindowControls from './lib/components/ui/WindowControls.svelte';
  import WorkspaceView from './lib/views/workspace/WorkspaceView.svelte';
  import CheckoutShell from './lib/views/checkout/CheckoutShell.svelte';
  import ToastViewport from './lib/components/ui/ToastViewport.svelte';
  import RepoSwitcherModal from './lib/modals/RepoSwitcherModal.svelte';
  import BranchPickerModal from './lib/modals/BranchPickerModal.svelte';
  import CreateBranchModal from './lib/modals/CreateBranchModal.svelte';
  import GitOperationModal from './lib/modals/GitOperationModal.svelte';
  import DiscardConfirmModal from './lib/modals/DiscardConfirmModal.svelte';
  import BatchSeriesModal from './lib/modals/BatchSeriesModal.svelte';
  import InteractiveRebaseModal from './lib/modals/InteractiveRebaseModal.svelte';
  import AutosquashModal from './lib/modals/AutosquashModal.svelte';
  import RewriteCommitModal, { type RewriteOperation } from './lib/modals/RewriteCommitModal.svelte';
  import ResetModal from './lib/modals/ResetModal.svelte';
  import CompareRevisionsModal from './lib/modals/CompareRevisionsModal.svelte';
  import NetworkActionModal from './lib/modals/NetworkActionModal.svelte';
  import StaleTrackingModal from './lib/modals/StaleTrackingModal.svelte';
  import StashActionModal from './lib/modals/StashActionModal.svelte';
  import { toolTabs, type ToolTab } from './lib/stores/toolTabs.svelte';
  import BranchCleanupModal from './lib/modals/BranchCleanupModal.svelte';
  import KeyboardShortcutsModal from './lib/modals/KeyboardShortcutsModal.svelte';
  import TagsModal from './lib/modals/TagsModal.svelte';
  import CommitDiffOverlay from './lib/views/diff/CommitDiffOverlay.svelte';
  import { router, type CheckoutView } from './lib/stores/router.svelte';
  import { BranchworkClient } from './lib/api/client';
  import { comparisonLabel, loadComparison } from './lib/git/comparison';
  import { exportCommitPatch } from './lib/git/patchExport';
  import { toasts } from './lib/stores/toast.svelte';
  import { listenNative } from './lib/api/transport';
  import { checkoutStore } from './lib/stores/checkout.svelte';
  import { workspaceStore } from './lib/stores/workspace.svelte';
  import { preferences } from './lib/stores/preferences.svelte';
  import type { LineInspectionTarget } from './lib/types/git';

  function openHistory(id: string, branch?: string) {
    if (router.route.page !== 'checkout') return;
    router.showCommit(router.route.checkoutId, id, branch);
  }
  type Dialog = { pushTarget?: { ref: string; oid: string }; checkoutId: string; action: string; target: string; operation?: string };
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
  const diff = $derived(currentCheckout ? activeDiff(currentCheckout) : null);
  const tool = $derived(currentCheckout ? toolTabs.active(currentCheckout) : null);
  const editorOpen = $derived(!!diff || !!tool);
  type CheckoutReview = { checkoutId: string; kind: 'discard' };
  let checkoutReview = $state.raw<CheckoutReview | null>(null);
  const activeReview = $derived(router.route.page === 'checkout' && checkoutReview?.checkoutId === router.route.checkoutId ? checkoutReview : null);
  /** Revision trees, line inspection, conflicts and stashes open as tabs beside the diff tabs. */
  function openTool(tab: ToolTab) {
    if (!currentCheckout) return;
    if (!editorOpen) diffOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    checkoutReview = null;
    dialog = null;
    toolTabs.open(currentCheckout, tab);
    router.recordTool(currentCheckout, tab);
  }
  function openLineInspection(target: LineInspectionTarget) { openTool({ kind: 'lines', target }); }
  function viewFor(value: string): CheckoutView | undefined {
    if (value === 'recovery' || value === 'worktrees' || value === 'backups') return value;
    if (value === 'remote-settings' || value.startsWith('remote-settings:') || value === 'network:remotes') return 'remotes';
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
      if (value.startsWith('remote-settings:')) {
        router.navigate({ page: 'checkout', checkoutId: router.route.checkoutId, initialView: view, upstreamRef: value.slice('remote-settings:'.length) });
      } else router.checkout(router.route.checkoutId, view);
      return;
    }
    if (value === 'discard') {
      if (router.route.page !== 'checkout') return;
      checkoutReview = { checkoutId: router.route.checkoutId, kind: value };
      dialog = null;
      return;
    }
    if (value.startsWith('conflict:')) { openTool({ kind: 'conflict', file: value.slice('conflict:'.length) }); return; }
    if (value === 'tree' || value.startsWith('tree:')) { openTool({ kind: 'tree', ref: value.slice('tree:'.length) || 'HEAD' }); return; }
    if (value === 'stashes' || value.startsWith('stashes:')) { openTool({ kind: 'stash', id: value.slice('stashes:'.length) || undefined }); return; }
    checkoutReview = null;
    const [command, ...parts] = value.split(':');
    const target = parts.join(':');
    if (command === 'show-commit') {
      dialog = null;
      openHistory(target, target);
      return;
    }
    const checkoutId = currentCheckout;
    if (command === 'export-commit' && target) {
      void exportCommitPatch(checkoutId, target);
      return;
    }
    if (command === 'working' && target) {
      dialog = null;
      void compareRevisions(target);
      return;
    }
    if ((command === 'compare' || command === 'compare-pair') && target) {
      dialog = null;
      if (command === 'compare-pair') void compareRevisions(parts[0], parts[1]);
      else void compareRevisions('HEAD', target);
      return;
    }
    if (command === 'push-branch') {
      dialog = { checkoutId, action: 'network', target: 'push', pushTarget: { ref: parts[0], oid: parts[1] } };
    } else if (command === 'network') {
      dialog = { checkoutId, action: 'network', target };
    } else if (command.startsWith('rewrite-')) {
      dialog = { checkoutId, action: 'rewrite', target, operation: command.slice('rewrite-'.length) };
    } else if (['merge','rebase','cherry-pick','revert','fixup','squash','reword','undo','rename','delete','tag','checkout'].includes(command)) {
      dialog = { checkoutId, action: 'operation', target, operation: command };
    } else {
      const action = ['create-branch', 'reset', 'interactive-rebase', 'autosquash', 'batch', 'batch-pick', 'stale-tracking', 'compare'].includes(command)
        ? command : value;
      dialog = { checkoutId, action, target };
    }
  }
  let diffOpener: HTMLElement | null = null;
  const openDiffEntry: OpenCommitDiff = (entry, mode) => {
    if (router.route.page !== 'checkout') return;
    const { checkoutId } = router.route;
    navigationIntent++;
    diffOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // F8 may have moved a tab away from the file that originally opened it.
    // Only an explicit resume should prefer that location over the clicked file.
    const file = mode === 'resume' ? getDiffReviewFile(checkoutId, entry) : null;
    restoreDiffLocation(checkoutId, entry, file, mode === 'pin');
    router.recordDiff(checkoutId, entry, file);
  };
  async function compareRevisions(from: string, to?: string) {
    const checkoutId = currentCheckout;
    const intent = ++navigationIntent;
    const route = router.route;
    const current = () => intent === navigationIntent && router.route === route;
    try {
      if (!to) {
        const client = new BranchworkClient(checkoutId);
        const { oid } = await client.runAction<{ oid: string }>('resolve', { ref: from });
        if (current()) openTool({ kind: 'working', id: oid, label: comparisonLabel(from) });
      } else {
        const entry = await loadComparison(checkoutId, { from, to, base: 'tip' });
        if (!current()) return;
        if (entry) openDiffEntry(entry);
        else toasts.notify(`${comparisonLabel(from)} and ${comparisonLabel(to)} have no differences.`);
      }
    } catch (cause) {
      if (current()) toasts.notifyError(cause);
    }
  }
  function restoreDiffOpener() {
    const opener = diffOpener;
    const checkout = currentCheckout;
    void tick().then(() => {
      if (checkout !== currentCheckout || editorOpen || open) return;
      if (opener?.isConnected && opener !== document.body && !opener.closest('[inert]')) opener.focus();
      // A checkout switch remounts the old opener. Applying a stash can
      // likewise replace an empty Local Changes view with the files list.
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>('.commit-files [data-path][aria-current="true"], .changed-file.selected, .recovery-panel .resolve')
          ?.focus();
        if (document.activeElement === document.body) document.querySelector<HTMLElement>('.commit-row.selected')?.focus();
      }
    });
  }
  function closeEditor(returnToOpener = true) {
    if (!currentCheckout) return;
    if (returnToOpener) restoreDiffOpener();
    hideDiffTabs(currentCheckout);
    toolTabs.activate(currentCheckout, null);
    if (returnToOpener) router.returnFromEditor();
  }
  $effect.pre(() => {
    currentCheckout;
    diffOpener = null;
  });
  $effect.pre(() => {
    if (!router.traversal) return;
    untrack(() => {
      navigationIntent++;
      dialog = null;
      checkoutReview = null;
      if (!currentCheckout) return;
      const destination = router.editorDestination;
      if (destination?.checkoutId === currentCheckout) {
        if ('tool' in destination) toolTabs.resume(currentCheckout, destination.tool);
        else {
          toolTabs.activate(currentCheckout, null);
          restoreDiffLocation(currentCheckout, destination.entry, destination.file);
        }
      } else if (editorOpen) {
        restoreDiffOpener();
        closeEditor(false);
      }
    });
  });
  $effect.pre(() => {
    const action = checkoutStore.action;
    const id = checkoutStore.id;
    if (!action || !id) return;
    untrack(() => {
      for (const tab of toolTabs.tabs(id)) {
        if (tab.kind !== 'conflict' || action.conflicts?.includes(tab.file)) continue;
        if (toolTabs.active(id)?.key === tab.key && currentCheckout === id) closeEditor();
        toolTabs.close(id, tab.key);
      }
    });
  });
  $effect(() => {
    if (checkoutReview && !activeReview) checkoutReview = null;
  });
  function switchRepository(id?: string) {
    // Native accelerators can arrive even while a review or a form owns the keyboard.
    const blocked = open || activeReview || document.querySelector('[role=dialog],.context-menu');
    // Entering CheckoutShell from Workspace already loads the registry. A
    // direct switch reuses the shell, and even a blocked open saved the folder.
    if (id && (currentCheckout || blocked)) workspaceStore.includeRepository(id);
    if (blocked) {
      if (id) toasts.notify('Close the current dialog, then switch to the repository from Workspace.');
      return;
    }
    if (id) router.checkout(id);
    else dispatch('repo-switcher');
  }
  onMount(() => {
    const removeOpen = listenNative('branchwork://open-repository', id => {
      if (typeof id === 'string' && id) switchRepository(id);
    });
    const removeSwitch = listenNative('branchwork://switch-repository', () => switchRepository());
    return () => { void removeOpen?.then(remove => remove()); void removeSwitch?.then(remove => remove()); };
  });
</script>
<svelte:window onmousedown={(event) => {
  if (event.button === 3 || event.button === 4) event.preventDefault();
}} onmouseup={(event) => {
  if (event.button !== 3 && event.button !== 4) return;
  event.preventDefault();
  if (open || activeReview || document.querySelector('[role=dialog],.context-menu')) return;
  if (event.button === 3) router.back();
  else router.forward();
}} onkeydown={(event) => {
  if (event.defaultPrevented || event.isComposing) return;
  const localDialog = document.querySelector('[role=dialog],.context-menu');
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    // Option+Arrow moves by word in Apple text fields.
    const field = event.target;
    if (/Mac|iPhone|iPad/.test(navigator.platform) && field instanceof HTMLElement &&
        (field.isContentEditable || field instanceof HTMLTextAreaElement ||
          (field instanceof HTMLInputElement && field.selectionStart !== null))) return;
    event.preventDefault();
    if (open || activeReview || localDialog || event.repeat) return;
    if (event.key === 'ArrowLeft') router.back();
    else router.forward();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (!event.repeat) switchRepository();
    return;
  }
  if (localDialog) return;
  if (event.key === 'Escape' && editorOpen && !open && !activeReview) { closeEditor(); return; }
  const target = event.target;
  if (open || activeReview || event.ctrlKey || event.metaKey || event.altKey ||
      (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"]')))) return;
  if (event.key === '?') {
    event.preventDefault();
    dispatch('shortcuts');
  }
  if (event.key === '/' && !editorOpen) {
    const search = document.querySelector<HTMLInputElement>('input[aria-keyshortcuts="/"]');
    if (search) { event.preventDefault(); search.focus(); }
  }
}} />
{#if window.__BRANCHWORK_TITLEBAR__}<WindowControls />{/if}
{#if router.route.page === 'workspace'}<WorkspaceView onswitch={() => dispatch('repo-switcher')} begincheckout={beginWorkspaceCheckout} />{:else}<CheckoutShell covered={editorOpen} checkoutId={router.route.checkoutId} initialView={router.route.initialView} onaction={dispatch} ondiff={openDiffEntry} />{/if}
{#if activeReview}
  {@const review = activeReview}
  {@const close = () => { if (checkoutReview === review) checkoutReview = null; }}
  {#key review}
    {#if review.kind === 'discard'}
      <DiscardConfirmModal checkout={review.checkoutId} onclose={close} />
    {/if}
  {/key}
{/if}
{#each dialog ? [dialog] : [] as session (session)}
  {@const { action, target } = session}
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
  {#if action === 'compare'}
    <CompareRevisionsModal bind:open={() => true, setOpen}
      onreview={entry => { if (dialog === session) openTool(entry); }}
      onopen={entry => { if (dialog === session) openDiffEntry(entry); }} />
  {/if}
  {#if action === 'network'}<NetworkActionModal pushTarget={session.pushTarget} initialAction={target === 'push' || target === 'pull' ? target : undefined} quick={target === 'push' || target === 'pull'} onpull={() => navigate('network:pull')} bind:open={() => true, setOpen} onsettings={() => navigate(session.pushTarget ? `remote-settings:${session.pushTarget.ref}` : 'remote-settings')} />{/if}
  {#if action === 'stale-tracking'}<StaleTrackingModal bind:open={() => true, setOpen} initialRemote={target || 'origin'} />{/if}
  {#if action === 'tags'}<TagsModal onaction={navigate} bind:open={() => true, setOpen} onopencommit={viewCommit} oncreate={() => navigate('tag')} />{/if}
  {#if action === 'save-stash'}<StashActionModal action="save" bind:open={() => true, setOpen} />{/if}
  {#if action === 'cleanup'}<BranchCleanupModal bind:open={() => true, setOpen} />{/if}
  {#if action === 'shortcuts'}<KeyboardShortcutsModal bind:open={() => true, setOpen} />{/if}
{/each}
{#if router.route.page === 'checkout' && editorOpen}
  {#key router.route.checkoutId}
    <CommitDiffOverlay checkoutId={router.route.checkoutId} commitId={diff?.id} file={diff?.file} parent={diff?.parent} oldPath={diff?.oldPath}
      base={diff?.base} labels={diff?.labels} {tool}
      onclose={() => closeEditor()} oninspect={openLineInspection}
      oncommit={(id) => { closeEditor(false); openHistory(id, id); }}
      ontoolchange={(tab) => router.recordTool(currentCheckout, tab)}
      onlocationchange={(entry, file) => router.recordDiff(currentCheckout, entry, file)}
      canBack={router.canBack} canForward={router.canForward} onback={() => router.back()} onforward={() => router.forward()} />
  {/key}
{/if}
<ToastViewport />
