<script lang="ts">
  import { Send, Sparkles } from '@lucide/svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { preferences } from '../../stores/preferences.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { toasts } from '../../stores/toast.svelte';
  let { onaction }: { onaction: (action: string) => void } = $props();
  let message = $state('');
  let busy = $state(false);
  let error = $state('');
  let draftCheckout = '';
  $effect(() => {
    if (checkoutStore.id !== draftCheckout) {
      draftCheckout = checkoutStore.id;
      message = preferences.drafts[checkoutStore.id] ?? '';
    }
  });
  function saveDraft(event: Event) {
    message = (event.currentTarget as HTMLTextAreaElement).value;
    preferences.setDraft(checkoutStore.id, message);
  }
  async function commit(amend?: '1') {
    busy = true;
    error = '';
    try { await checkoutStore.commit(message, amend); message = ''; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); toasts.notifyError(cause); }
    finally { busy = false; }
  }
</script>
<section class="commit-composer">
  <textarea id="msg" bind:value={message} oninput={saveDraft} placeholder="Commit message" aria-label="Commit message" disabled={busy}></textarea>
  <div id="commitError" class="error" role="alert" hidden={!error}>{error}</div>
  <div class="composer-help"><span id="commitHelp">{checkoutStore.status?.stagedCount ?? 0} staged changes</span><button onclick={() => onaction('staged-review')}>Review staged</button></div>
  <div class="composer-actions"><Button variant="ghost" size="sm" onclick={() => onaction('amend')}>{#snippet icon()}<Sparkles size={13} />{/snippet}Amend</Button><Button id="commit" variant="primary" size="sm" disabled={busy || !message.trim() || !checkoutStore.status?.stagedCount} onclick={() => commit()}>{#snippet icon()}<Send size={13} />{/snippet}{busy ? 'Committing…' : 'Commit'}</Button></div>
</section>
