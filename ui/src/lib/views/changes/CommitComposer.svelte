<script lang="ts">
  import { Send, Sparkles } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';

  let { onaction, onreviewstaged }: { onaction: (action: string) => void; onreviewstaged: (partial?: boolean) => void } = $props();
  const message = $derived(preferences.drafts[checkoutStore.id] ?? '');
  const stagedCount = $derived(checkoutStore.status?.stagedCount ?? 0);
  const lastCommit = $derived(checkoutStore.lastCommit?.checkout === checkoutStore.id ? checkoutStore.lastCommit : undefined);
  const partialCount = $derived.by(() => {
    const unstaged = new Set(checkoutStore.changedFiles.filter(file => !file.staged).map(file => file.path));
    return checkoutStore.changedFiles.filter(file => file.staged && unstaged.has(file.path)).length;
  });
  let error = $state('');
  $effect(() => {
    checkoutStore.id;
    error = '';
  });

  async function commit() {
    const checkout = checkoutStore.id;
    error = '';
    try { await checkoutStore.commit(message); }
    catch (cause) {
      if (checkoutStore.id === checkout) error = cause instanceof Error ? cause.message : String(cause);
    }
  }
</script>

<section class="commit-composer">
  {#if lastCommit}
    <div class="composer-help">
      <span role="status">{lastCommit.previousTip ? 'Latest commit amended.' : 'Commit created.'}</span>
      {#if lastCommit.id}<button onclick={() => onaction(`show-commit:${lastCommit.id}`)}>View commit</button>{/if}
      {#if lastCommit.previousTip}<button onclick={() => onaction(`show-commit:${lastCommit.previousTip}`)}>View previous tip</button>{/if}
    </div>
  {/if}
  <textarea id="msg" value={message} oninput={(event) => preferences.setDraft(checkoutStore.id, event.currentTarget.value)}
    placeholder="Commit message" aria-label="Commit message" aria-describedby="commitHelp" disabled={checkoutStore.busy}></textarea>
  <div id="commitError" class="error" role="alert" hidden={!error}>{error}</div>
  <div class="composer-help">
    <span id="commitHelp">{stagedCount} staged changes</span>
    {#if stagedCount}<button onclick={() => onreviewstaged()}>Review staged</button>{/if}
  </div>
  {#if partialCount}
    <div class="composer-help">
      <span>{partialCount} staged {partialCount === 1 ? 'file also has' : 'files also have'} unstaged changes</span>
      <button onclick={() => onreviewstaged(true)}>Review partially staged</button>
    </div>
  {/if}
  <div class="composer-actions">
    {#if checkoutStore.status?.head}
      <Button variant="ghost" size="sm" disabled={checkoutStore.busy} onclick={() => onaction('amend')}>
        {#snippet icon()}<Sparkles size={13} />{/snippet}
        {stagedCount ? 'Amend latest…' : 'Edit latest message…'}
      </Button>
    {/if}
    <Button id="commit" variant="primary" size="sm" disabled={checkoutStore.busy || !message.trim() || !stagedCount} onclick={commit}>
      {#snippet icon()}<Send size={13} />{/snippet}
      {checkoutStore.busy ? 'Committing…' : 'Commit staged'}
    </Button>
  </div>
</section>
