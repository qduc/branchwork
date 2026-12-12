<script lang="ts">
  import { Check, History } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';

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
  $effect(() => {
    checkoutStore.id;
    error = '';
  });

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
  {#key checkoutStore.id}
    <textarea id="msg" value={message} use:restoreCursor={checkoutStore.id}
      oninput={(event) => {
        preferences.setDraft(checkoutStore.id, event.currentTarget.value);
        saveCursor(event.currentTarget);
      }}
      onselect={(event) => saveCursor(event.currentTarget)} onblur={(event) => saveCursor(event.currentTarget)}
      placeholder="Commit message" aria-label="Commit message" aria-describedby="commitHelp" disabled={checkoutStore.busy}></textarea>
  {/key}
  <div id="commitError" class="error" role="alert" hidden={!error}>{error}</div>
  <div class="composer-help">
    <span id="commitHelp">{stagedCount} staged {stagedCount === 1 ? 'change' : 'changes'}</span>
    {#if stagedCount}<button onclick={() => onreviewstaged()}>Review staged</button>{/if}
  </div>
  {#if partialCount}
    <div class="composer-help">
      <span>{partialCount} staged {partialCount === 1 ? 'file also has' : 'files also have'} unstaged changes</span>
      <button onclick={() => onreviewstaged(true)}>Review partially staged</button>
    </div>
  {/if}
  <div class="composer-actions">
    <Button id="commit" variant="primary" disabled={!canCommit} onclick={commit}>
      {checkoutStore.busy ? 'Committing…' : 'Commit staged'}
    </Button>
    {#if checkoutStore.status?.head}
      <Button variant="ghost" disabled={locked} onclick={() => onaction('amend')}>
        {#snippet icon()}<History size={14} />{/snippet}
        {stagedCount ? 'Amend latest…' : 'Edit latest message…'}
      </Button>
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
  .commit-result { display: inline-flex; align-items: center; gap: 4px; color: var(--color-green); }
</style>
