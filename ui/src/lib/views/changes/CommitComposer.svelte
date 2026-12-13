<script lang="ts">
  import { Check, History } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { BranchworkClient, type CheckoutRevision } from '../../api/client';
  import { plural } from '../../text';

  let { onaction, onreviewstaged, pending = false }: {
    onaction: (action: string) => void;
    onreviewstaged: (partial?: boolean) => void;
    pending?: boolean;
  } = $props();
  const message = $derived(preferences.drafts[checkoutStore.id] ?? '');
  const stagedCount = $derived(checkoutStore.status?.stagedCount ?? 0);
  const locked = $derived(checkoutStore.busy || pending);
  const canCommit = $derived(!locked && !!message.trim() && stagedCount > 0);
  const lastCommit = $derived(checkoutStore.lastCommit?.checkout === checkoutStore.id ? checkoutStore.lastCommit : undefined);
  const canPush = $derived(!!lastCommit?.currentRef && lastCommit.currentRef === checkoutStore.status?.currentRef);
  const partialCount = $derived.by(() => {
    const unstaged = new Set(checkoutStore.changedFiles.filter(file => !file.staged).map(file => file.path));
    return checkoutStore.changedFiles.filter(file => file.staged && unstaged.has(file.path)).length;
  });
  let error = $state('');
  /**
   * Amend is a mode of the composer, as in JetBrains: the field shows the latest commit's
   * message while the draft for the next commit stays saved untouched.
   */
  type Amend = { checkout: string; revision: CheckoutRevision; original: string; count: number; message: string; includeStaged: boolean };
  let amend = $state<Amend | null>(null);
  let amendLoading = $state(false);
  let amendRequest = 0;
  const amending = $derived(amend?.checkout === checkoutStore.id ? amend : null);
  const canAmend = $derived(!locked && !!amending?.message.trim() &&
    (amending.includeStaged || amending.message.trim() !== amending.original.trim()));
  $effect(() => {
    checkoutStore.id;
    error = '';
    amend = null;
    amendRequest++;
  });

  async function toggleAmend(on: boolean) {
    const request = ++amendRequest;
    error = '';
    amend = null;
    if (!on) { amendLoading = false; return; }
    const { id, status } = checkoutStore;
    if (!status?.tree || !status.head || status.currentRef === undefined) return;
    const revision = { tree: status.tree, currentRef: status.currentRef, head: status.head };
    amendLoading = true;
    try {
      const review = await new BranchworkClient(id).previewAmend(revision);
      if (request === amendRequest && checkoutStore.id === id) {
        amend = { checkout: id, revision, original: review.message, count: review.count, message: review.message, includeStaged: review.count > 0 };
      }
    } catch (cause) {
      if (request === amendRequest) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (request === amendRequest) amendLoading = false;
    }
  }

  async function saveAmend() {
    const current = amending;
    if (!current || !canAmend) return;
    error = '';
    try {
      await checkoutStore.commit(current.message, { checkout: current.checkout, revision: current.revision, mode: current.includeStaged ? '1' : 'message' });
      if (amend === current) amend = null;
    } catch (cause) {
      if (checkoutStore.id === current.checkout) error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  function restoreCursor(node: HTMLTextAreaElement, checkout: string) {
    const cursor = (preferences.checkoutState[checkout] as { draftCursor?: unknown } | undefined)?.draftCursor;
    if (Array.isArray(cursor) && cursor.length === 2 && cursor.every(value => Number.isInteger(value) && value >= 0)) {
      node.setSelectionRange(cursor[0], cursor[1]);
    }
  }

  function saveCursor(node: HTMLTextAreaElement) {
    const { id } = checkoutStore;
    if (!id) return;
    const cursor = [node.selectionStart, node.selectionEnd];
    const saved = (preferences.checkoutState[id] as { draftCursor?: number[] } | undefined)?.draftCursor;
    if (saved?.[0] !== cursor[0] || saved?.[1] !== cursor[1]) {
      preferences.rememberCheckout(id, { draftCursor: cursor });
    }
  }

  async function commit() {
    if (!canCommit) return;
    const checkout = checkoutStore.id;
    error = '';
    try { await checkoutStore.commit(message); }
    catch (cause) {
      if (checkoutStore.id === checkout) error = cause instanceof Error ? cause.message : String(cause);
    }
  }
</script>

<section class="commit-composer" aria-label="Commit staged changes">
  {#if lastCommit}
    <div class="composer-help">
      <span class="commit-result" role="status"><Check size={13} />{lastCommit.previousTip ? 'Latest commit amended.' : 'Commit created.'}</span>
      {#if lastCommit.id}<button onclick={() => onaction(`show-commit:${lastCommit.id}`)}>View commit</button>{/if}
      <button disabled={locked || !canPush} title={!canPush ? 'Check out the branch with this commit to push it.' : undefined}
        onclick={() => onaction('network:push')}>Push…</button>
      {#if lastCommit.previousTip}<button onclick={() => onaction(`show-commit:${lastCommit.previousTip}`)}>View previous tip</button>{/if}
    </div>
  {/if}
  {#if amending}
    <textarea id="msg" bind:value={amending.message} aria-label="Amended commit message" aria-describedby="commitHelp"
      disabled={checkoutStore.busy}></textarea>
  {:else}
  {#key checkoutStore.id}
    <textarea id="msg" value={message} use:restoreCursor={checkoutStore.id}
      oninput={(event) => {
        preferences.setDraft(checkoutStore.id, event.currentTarget.value);
        saveCursor(event.currentTarget);
      }}
      onselect={(event) => saveCursor(event.currentTarget)} onblur={(event) => saveCursor(event.currentTarget)}
      placeholder="Commit message" aria-label="Commit message" aria-describedby="commitHelp" disabled={checkoutStore.busy || amendLoading}></textarea>
  {/key}
  {/if}
  <div id="commitError" class="error" role="alert" hidden={!error}>{error}</div>
  <div class="composer-help">
    {#if amending?.count}
      <label class="checkbox" id="commitHelp"><input type="checkbox" bind:checked={amending.includeStaged} disabled={locked} />
        Include {plural(amending.count, 'staged file')}</label>
    {:else if amending}
      <span id="commitHelp">Edits the message of {checkoutStore.status?.head?.slice(0, 7)}</span>
    {:else}
    <span id="commitHelp">{stagedCount} staged {stagedCount === 1 ? 'change' : 'changes'}</span>
    {/if}
    {#if stagedCount}<button onclick={() => onreviewstaged()}>Review staged</button>{/if}
  </div>
  {#if partialCount}
    <div class="composer-help">
      <span>{partialCount} staged {partialCount === 1 ? 'file also has' : 'files also have'} unstaged changes</span>
      <button onclick={() => onreviewstaged(true)}>Review partially staged</button>
    </div>
  {/if}
  <div class="composer-actions">
    {#if amending}
      <Button id="commit" variant="primary" disabled={!canAmend} onclick={saveAmend}>
        {checkoutStore.busy ? 'Amending…' : amending.includeStaged ? 'Amend commit' : 'Save message'}
      </Button>
    {:else}
      <Button id="commit" variant="primary" disabled={!canCommit || amendLoading} onclick={commit}>
        {checkoutStore.busy ? 'Committing…' : 'Commit staged'}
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
