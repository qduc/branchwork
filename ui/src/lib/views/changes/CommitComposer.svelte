<script module lang="ts">
  import type { CheckoutRevision } from '../../api/client';

  // Local Changes unmounts when opening the Log or another checkout. Keep the
  // review with its original Git snapshot so returning can't retarget an amend.
  type Amend = {
    revision: CheckoutRevision; original: string; count: number; message: string;
    includeStaged: boolean; cursor?: [number, number];
  };
  const amendments = $state<Record<string, Amend>>({});
  const failures = $state<Record<string, { message: string; toastId?: number }>>({});
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { Check, History } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { scrollable } from '../../components/ui/scrollable';
  import { BranchworkClient } from '../../api/client';
  import { toasts } from '../../stores/toast.svelte';
  import { plural } from '../../text';

  let { shownStaged, onaction, onreviewstaged, oncommitted, pending = false }: {
    shownStaged: number;
    onaction: (action: string) => void;
    oncommitted: () => void;
    onreviewstaged: (partial?: boolean) => void;
    pending?: boolean;
  } = $props();
  const draftKey = $derived(checkoutStore.draftKey);
  const message = $derived(preferences.drafts[draftKey] ?? '');
  const stagedCount = $derived(checkoutStore.status?.stagedCount ?? 0);
  const locked = $derived(checkoutStore.busy || pending);
  const canCommit = $derived(!locked && !!message.trim() && stagedCount > 0);
  const lastCommit = $derived(checkoutStore.lastCommit);
  const canPush = $derived(!!lastCommit?.currentRef && lastCommit.currentRef === checkoutStore.status?.currentRef);
  const partialCount = $derived.by(() => {
    const unstaged = new Set(checkoutStore.changedFiles.filter(file => !file.staged).map(file => file.path));
    return checkoutStore.changedFiles.filter(file => file.staged && unstaged.has(file.path)).length;
  });
  const branchKey = $derived(JSON.stringify([checkoutStore.id, checkoutStore.status?.currentRef]));
  const error = $derived(failures[branchKey]?.message ?? '');
  let amendLoading = $state(false);
  let amendRequest = 0;
  const amending = $derived(amendments[branchKey]);
  const tipChanged = $derived(amending && amending.revision.head !== checkoutStore.status?.head);
  const indexChanged = $derived(amending && amending.revision.tree !== checkoutStore.status?.tree);
  const scopeCount = $derived(amending && !indexChanged ? amending.count : stagedCount);
  const hidden = $derived(Math.max(0, scopeCount - shownStaged));
  const scope = $derived(plural(scopeCount, 'staged file') + (hidden ? ` · ${hidden} hidden` : ''));
  const canAmend = $derived(!locked && !amendLoading && !tipChanged && !indexChanged && !!amending?.message.trim() &&
    (amending.includeStaged || amending.message.trim() !== amending.original.trim()));
  $effect(() => {
    branchKey;
    amendLoading = false;
    return () => { amendRequest++; };
  });

  async function toggleAmend(on: boolean, previous?: Amend) {
    const request = ++amendRequest;
    delete failures[branchKey];
    if (!previous) delete amendments[branchKey];
    if (!on) { amendLoading = false; return; }
    const { id, status } = checkoutStore;
    if (!status?.tree || !status.head || status.currentRef === undefined || (previous && tipChanged)) return;
    const revision = { tree: status.tree, currentRef: status.currentRef, head: status.head };
    amendLoading = true;
    try {
      const review = await new BranchworkClient(id).previewAmend(revision);
      if (request === amendRequest && checkoutStore.id === id) {
        amendments[branchKey] = {
          revision, original: review.message, count: review.count, cursor: previous?.cursor,
          message: previous?.message ?? review.message,
          includeStaged: !previous && review.count > 0,
        };
        if (previous && review.count) onreviewstaged();
      }
    } catch (cause) {
      if (request === amendRequest) {
        failures[branchKey] = { message: cause instanceof Error ? cause.message : String(cause) };
        await checkoutStore.refresh();
      }
    } finally {
      if (request === amendRequest) amendLoading = false;
    }
  }

  let viewCommit = $state<HTMLButtonElement>();

  function restoreFocus() {
    return document.activeElement === document.body || document.activeElement?.id === 'commit';
  }

  function showingResult() {
    const result = document.querySelector('.commit-result');
    return !!result && !result.closest('[inert]') && !document.getElementById('expandedWorktreeDiff');
  }

  // On return, the inline result takes over from the background notification.
  $effect(() => {
    const success = lastCommit?.toastId;
    const failure = failures[branchKey]?.toastId;
    untrack(() => {
      if (success && showingResult()) toasts.dismiss(success);
      if (failure) toasts.dismiss(failure);
    });
  });

  async function save() {
    const current = amending;
    if (current ? !canAmend : !canCommit) return;
    const key = branchKey;
    const { id, status } = checkoutStore;
    const request = amendRequest;
    delete failures[key];
    try {
      const result = await checkoutStore.commit(current?.message ?? message, showingResult, current && {
        checkout: id, revision: current.revision, mode: current.includeStaged ? '1' : 'message',
      });
      delete amendments[key];
      if (request !== amendRequest) return;
      if (!current || current.includeStaged) oncommitted();
      await tick();
      if (request === amendRequest && lastCommit?.id === result.id && showingResult() && restoreFocus()) {
        (document.querySelector<HTMLElement>('.changed-file.selected') ?? viewCommit)?.focus();
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      const toastId = request !== amendRequest && status
        ? toasts.notify(current ? 'Amend failed.' : 'Commit failed.', 'error', `${checkoutStore.operationLabel(status)} — ${reason}`)
        : undefined;
      failures[key] = { message: reason, toastId };
      await tick();
      if (request === amendRequest && restoreFocus()) document.getElementById('msg')?.focus();
    }
  }

  function restoreAmendCursor(node: HTMLTextAreaElement, draft: Amend) {
    if (draft.cursor) node.setSelectionRange(...draft.cursor);
  }

  function saveAmendCursor(node: HTMLTextAreaElement) {
    if (node.isConnected && amending) amending.cursor = [node.selectionStart, node.selectionEnd];
  }

  function restoreCursor(node: HTMLTextAreaElement, checkout: string) {
    const cursor = (preferences.checkoutState[checkout] as { draftCursor?: unknown } | undefined)?.draftCursor;
    if (Array.isArray(cursor) && cursor.length === 2 && cursor.every(value => Number.isInteger(value) && value >= 0)) {
      node.setSelectionRange(cursor[0], cursor[1]);
    }
  }

  function saveCursor(node: HTMLTextAreaElement) {
    if (!node.isConnected || !checkoutStore.status) return;
    const id = draftKey;
    const cursor = [node.selectionStart, node.selectionEnd];
    const saved = (preferences.checkoutState[id] as { draftCursor?: number[] } | undefined)?.draftCursor;
    if (saved?.[0] !== cursor[0] || saved?.[1] !== cursor[1]) {
      preferences.rememberCheckout(id, { draftCursor: cursor });
    }
  }

</script>

<section class="commit-composer" aria-label="Commit staged changes">
  {#if lastCommit}
    <div class="composer-help">
      <span class="commit-result" role="status"><Check size={13} />{lastCommit.previousTip ? 'Latest commit amended.' : 'Commit created.'}</span>
      {#if lastCommit.id}<button bind:this={viewCommit} onclick={() => onaction(`show-commit:${lastCommit.id}`)}>View commit</button>{/if}
      <button disabled={locked || !canPush} title={!canPush ? 'Check out the branch with this commit to push it.' : undefined}
        onclick={() => onaction('network:push')}>Push…</button>
      {#if lastCommit.previousTip}<button onclick={() => onaction(`show-commit:${lastCommit.previousTip}`)}>View previous tip</button>{/if}
    </div>
  {/if}
  {#if amending}
    <textarea id="msg" bind:value={amending.message} use:restoreAmendCursor={amending}
      onselect={(event) => saveAmendCursor(event.currentTarget)} onblur={(event) => saveAmendCursor(event.currentTarget)}
      aria-label="Amended commit message" aria-describedby="commitHelp"
      disabled={checkoutStore.busy}></textarea>
  {:else}
  {#key draftKey}
    <textarea id="msg" value={message} use:restoreCursor={draftKey}
      oninput={(event) => {
        preferences.setDraft(draftKey, event.currentTarget.value);
        saveCursor(event.currentTarget);
      }}
      onselect={(event) => saveCursor(event.currentTarget)} onblur={(event) => saveCursor(event.currentTarget)}
      placeholder="Commit message" aria-label="Commit message" aria-describedby="commitHelp" disabled={!checkoutStore.status || checkoutStore.busy || amendLoading}></textarea>
  {/key}
  {/if}
  <div id="commitError" class="error" role="alert" hidden={!error} use:scrollable={error}>
    {#if /^(Author|Committer) identity unknown\b/.test(error)}
      <div class="identity-help">
        Git needs your name and email. Set them in this checkout, then retry.
        <code>git config user.name "Your Name"<br />git config user.email "you@example.com"</code>
        <details><summary>Git details</summary>{error}</details>
      </div>
    {:else}
      {error}
    {/if}
  </div>
  <div class="composer-help">
    {#if tipChanged}
      <span id="commitHelp" role="alert">The latest commit changed. Copy any edits you want to keep before restarting Amend.</span>
    {:else if amending && indexChanged}
      <span id="commitHelp" role="status">The staged files changed.</span>
      <button disabled={locked || amendLoading} onclick={() => amending && toggleAmend(true, amending)}>Refresh amend review</button>
    {:else if amending?.count}
      <label class="checkbox" id="commitHelp"><input type="checkbox" bind:checked={amending.includeStaged} disabled={locked} />
        Include {scope}</label>
    {:else if amending}
      <span id="commitHelp">Edits the message of {amending.revision.head?.slice(0, 7)}</span>
    {:else}
      <span id="commitHelp">{scope}</span>
    {/if}
    {#if stagedCount && !indexChanged}
      <button onclick={() => onreviewstaged()}>{hidden ? 'Review all staged' : 'Review staged'}</button>
    {/if}
  </div>
  {#if partialCount}
    <div class="composer-help">
      <span>{partialCount} staged {partialCount === 1 ? 'file also has' : 'files also have'} unstaged changes</span>
      <button onclick={() => onreviewstaged(true)}>Review partially staged</button>
    </div>
  {/if}
  <div class="composer-actions">
    {#if amending}
      <Button id="commit" variant="primary" disabled={!canAmend} onclick={save}>
        {checkoutStore.busy ? 'Amending…' : amending.includeStaged ? 'Amend commit' : 'Save message'}
        {#if amending.includeStaged && hidden && !indexChanged && !tipChanged}<span class="sr-only"> with {scope}</span>{/if}
      </Button>
    {:else}
      <Button id="commit" variant="primary" disabled={!canCommit || amendLoading} onclick={save}>
        {#if checkoutStore.busy}Committing…
        {:else if hidden}Commit {plural(stagedCount, 'staged file')}<span class="sr-only"> including {plural(hidden, 'hidden file')}</span>
        {:else}Commit staged{/if}
      </Button>
    {/if}
    {#if checkoutStore.status?.head}
      <label class="checkbox amend-toggle" title="The previous commit is saved in History backups.">
        <input type="checkbox" checked={!!amending || amendLoading} disabled={locked}
          onchange={(event) => toggleAmend(event.currentTarget.checked)} />
        <History size={13} />Amend
      </label>
    {/if}
  </div>
</section>

<style>
  .commit-composer {
    display: grid;
    flex: none;
    gap: 7px;
    max-height: 65%;
    padding: 9px 10px 10px;
    overflow: auto;
    border-top: 1px solid var(--color-line);
    background: var(--color-panel);
  }
  textarea {
    min-height: 76px;
    max-height: min(200px, 28dvh);
    padding: 7px 8px;
    font-size: 13px;
  }
  .identity-help { white-space: normal; }
  .identity-help code { display: block; margin-top: 4px; font-size: 12px; color: var(--color-text); }
  .identity-help details { white-space: pre-wrap; margin-top: 4px; }
  .identity-help summary { cursor: pointer; color: var(--color-accent); }
  .composer-help, .composer-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }
  .composer-help {
    justify-content: space-between;
    color: var(--color-muted);
    font-size: 12px;
  }
  .composer-help button {
    padding: 2px 0;
    color: var(--color-accent);
    white-space: nowrap;
  }
  .composer-help button:hover { text-decoration: underline; }
  .composer-actions { justify-content: flex-start; }
  .composer-actions :global(.button) { font-size: 12px; }
  .amend-toggle { display: inline-flex; align-items: center; gap: 5px; margin-left: auto; color: var(--color-muted); font-size: 12px; }
  .composer-help .checkbox { display: inline-flex; align-items: center; gap: 5px; }
  .commit-result { display: inline-flex; align-items: center; gap: 4px; color: var(--color-green); }
</style>
