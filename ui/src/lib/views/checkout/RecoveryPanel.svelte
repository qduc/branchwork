<script module lang="ts">
  import { SvelteMap } from 'svelte/reactivity';

  // Returning to the panel may create a new instance before Git finishes.
  const attempts = new SvelteMap<string, { token: string; error?: string }>();
</script>

<script lang="ts">
  import { scrollable } from '../../components/ui/scrollable';
  import { tick } from 'svelte';
  import { checkoutStore } from '../../stores/checkout.svelte';
  import { toolTabs } from '../../stores/toolTabs.svelte';
  import { hasConflictDraft, pruneConflictDrafts } from '../../stores/conflictDrafts';
  import { BranchworkClient } from '../../api/client';
  import { toasts } from '../../stores/toast.svelte';
  import { plural } from '../../text';
  import Button from '../../components/ui/Button.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Verdict from '../../components/ui/Verdict.svelte';

  /**
   * The interrupted operation is the view itself: conflicts and the way forward are
   * visible without a dialog. Continue runs directly; Skip and Abort can drop edits,
   * so each keeps a confirmation (docs/dialog-design.md).
   */
  type Decision = 'abort' | 'continue' | 'skip';
  type Recovery = {
    operation: string;
    currentRef: string;
    head: string;
    conflicts: string[];
    recovery: ({
      token: string | null;
      paths: string[];
      stopped: string;
      mergeHeads?: { oid: string; branch: string | null }[];
      staged?: string[];
    } & Record<Decision, boolean>) | null;
    rebasing: string | null;
  };
  const confirmations = {
    abort: { title: 'Abort', verdict: 'Stops the operation and discards its resolutions', detail: 'Git may also discard other tracked changes made during the operation.' },
    skip: { title: 'Skip commit', verdict: 'Drops the commit Git stopped on', detail: 'Git discards edits for this commit and moves to the next one.' },
  };
  let { onaction }: { onaction: (action: string) => void } = $props();
  let current = $state<Recovery>();
  let loading = $state(true);
  const attempt = $derived(attempts.get(checkoutStore.id));
  const busy = $derived(!!attempt && attempt.error === undefined);
  let reviewError = $state('');
  const error = $derived(reviewError || (attempt?.token === current?.recovery?.token && attempt?.error) || '');
  let paused = $state(false);
  let confirming = $state<{ decision: 'abort' | 'skip'; token: string }>();
  let panel: HTMLElement;
  let openedFile: string | undefined;
  let followOperation = true;
  let request = 0;
  const merging = $derived(current?.operation === 'merge');
  // Use the destination captured with the recovery token. A separate
  // checkout refresh can describe a different branch.
  const branch = $derived(current?.rebasing ?? (current?.currentRef
    ? current.currentRef.replace(/^refs\/heads\//, '')
    : current?.head ? `Detached HEAD · ${current.head.slice(0, 12)}` : undefined));
  const context = $derived([checkoutStore.repositoryLabel, branch, current?.recovery?.stopped?.slice(0, 12)].filter(Boolean).join(' · '));

  $effect(() => {
    // Reload whenever the checkout or its operation state changes.
    void checkoutStore.action;
    void load(checkoutStore.id);
  });

  // A checkout switch remounts this list under the open conflict editor.
  // Restore its opener before the generic editor fallback picks the first row.
  $effect(() => {
    const tab = toolTabs.active(checkoutStore.id);
    if (tab?.kind === 'conflict') {
      openedFile = tab.file;
    } else if (!tab && openedFile && !panel.closest('[inert]') && document.activeElement === document.body) {
      const index = current?.conflicts.indexOf(openedFile) ?? -1;
      panel.querySelectorAll<HTMLButtonElement>('.resolve')[index]?.focus();
    }
  });

  $effect(() => {
    // A rejected operation replaces the previously focused action.
    if (!error || !panel?.isConnected || panel.closest('[inert]') || document.activeElement !== document.body) return;
    panel.querySelector<HTMLElement>('.recovery-actions button:enabled')?.focus();
  });

  function checkAgain() {
    attempts.delete(checkoutStore.id);
    followOperation = true;
    void load(checkoutStore.id);
  }

  async function load(checkout: string) {
    const generation = ++request;
    loading = true;
    reviewError = '';
    try {
      const result = await new BranchworkClient(checkout).runAction<Recovery>('state', { scope: 'operation' });
      if (generation !== request || !panel?.isConnected) return;
      const previous = openedFile ? current?.conflicts.indexOf(openedFile) ?? -1 : -1;
      current = result;
      const previousAttempt = attempts.get(checkout);
      if (previousAttempt?.error && previousAttempt.token !== result.recovery?.token) attempts.delete(checkout);
      if (confirming && confirming.token !== result.recovery?.token) {
        confirming = undefined;
        reviewError = 'The operation or files changed. Check again before confirming.';
      }
      if (followOperation || (previous >= 0 && openedFile && !result.conflicts.includes(openedFile))) {
        followOperation = false;
        if (openedFile && !result.conflicts.includes(openedFile)) openedFile = undefined;
        loading = false;
        await tick();
        if (!panel?.isConnected || generation !== request || panel.closest('[inert]') ||
            (document.activeElement !== document.body && document.activeElement?.id !== 'reviewRecovery')) return;
        const rows = panel.querySelectorAll<HTMLButtonElement>('li button');
        const row = rows[Math.min(Math.max(0, previous), rows.length - 1)];
        const next = (!error && row && !row.disabled ? row : null) ??
          panel.querySelector<HTMLElement>('.recovery-actions button.primary:enabled') ?? panel;
        next.focus();
      }
    } catch (cause) {
      if (generation === request) { current = undefined; confirming = undefined; reviewError = cause instanceof Error ? cause.message : String(cause); }
    } finally {
      if (generation === request) loading = false;
    }
  }

  async function recover(decision: Decision) {
    const token = current?.recovery?.token;
    if (busy || loading || error || !current?.recovery?.[decision] || !token) return;
    if (decision !== 'continue' && (decision !== confirming?.decision || token !== confirming.token)) return;
    const { operation } = current;
    const checkout = checkoutStore.id;
    const source = context;
    attempts.set(checkout, { token });
    try {
      const result = await new BranchworkClient(checkout).runAction<{ ok: true; paused?: boolean }>('recover', { decision, token }, '');
      pruneConflictDrafts(checkout, {});
      confirming = undefined;
      paused = !!result.paused;
      followOperation = true;
      if (!result.paused) {
        const outcome = decision === 'abort' ? 'aborted' : decision === 'skip' ? 'skipped the current commit'
          : operation === 'merge' ? 'committed' : 'continued';
        toasts.notify(`${operation[0].toUpperCase() + operation.slice(1)} ${outcome}.`, 'success', source);
      }
      await checkoutStore.refreshAfterOperation(checkout, true);
      attempts.delete(checkout);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      attempts.set(checkout, { token, error: reason });
      confirming = undefined;
      if (!panel?.isConnected) toasts.notify(`Could not ${decision} ${operation}.`, 'error', `${source} — ${reason}`);
    }
  }
</script>

<section bind:this={panel} class="recovery-panel" aria-label="Interrupted operation" tabindex="-1">
  {#if loading && !current}
    <Verdict tone="busy">Checking the operation…</Verdict>
  {:else if error && !current}
    <Verdict tone="danger">{error}</Verdict>
    <div class="recovery-actions"><Button onclick={checkAgain} disabled={busy}>Check again</Button></div>
  {:else if current?.operation}
    {@const conflicts = current.conflicts}
    {@const recovery = current.recovery}
    <header>
      <h2>{merging && recovery?.continue && !error ? 'Finish merge' : current.operation[0].toUpperCase() + current.operation.slice(1) + ' paused'}</h2>
      {#if merging && recovery?.mergeHeads?.length}
        <p>{checkoutStore.repositoryLabel ? `${checkoutStore.repositoryLabel} · ` : ''}Merging into <strong>{branch}</strong></p>
        {#each recovery.mergeHeads as source}
          <p>Incoming <code title={source.oid}>{source.oid.slice(0, 12)}</code>{#if source.branch}{' · '}<strong>{source.branch}</strong> at review{/if}</p>
        {/each}
      {:else}
        <p>{context}</p>
      {/if}
    </header>
    {#if error}
      <div class="modal-error" role="alert" use:scrollable={error}>{error}</div>
      <div class="recovery-actions"><Button variant="primary" onclick={checkAgain} disabled={busy}>Check again</Button></div>
    {/if}
    {#if conflicts.length}
      <Verdict tone="warn">{paused ? 'Git stopped on another conflict. ' : ''}Resolve {plural(conflicts.length, 'file')} to continue</Verdict>
      <ul class="confirm-list" aria-label="Conflicted files">
        {#each conflicts as file (file)}
          <li><button type="button" class="resolve" disabled={busy} onclick={() => { openedFile = file; onaction(`conflict:${file}`); }}>
            <code>{file}</code><span>{hasConflictDraft(checkoutStore.id, file) ? 'Resume draft…' : 'Resolve…'}</span>
          </button></li>
        {/each}
      </ul>
    {:else if recovery && !error}
      <Verdict tone="ok" note={!merging ? undefined : recovery.staged?.length === 0
        ? 'The staged result matches the current commit. Git will still create a merge commit and leave unstaged edits out.'
        : 'The merge commit includes all staged changes and excludes unstaged edits.'}>All conflicts are resolved</Verdict>
      {#if merging && recovery.staged?.length}
        <details>
          <summary>{plural(recovery.staged.length, 'staged file')}</summary>
          <ul class="confirm-list" aria-label="Staged files">
            {#each recovery.staged as file}<li><code>{file}</code></li>{/each}
          </ul>
        </details>
      {/if}
    {:else if !recovery}
      <Verdict tone="info" note="Finish it with Git, then refresh Branchwork.">Branchwork can't continue this operation</Verdict>
    {/if}
    {#if recovery?.token && !error}
      {@const token = recovery.token}
      <div class="recovery-actions">
        <Button variant="ghost" onclick={() => confirming = { decision: 'abort', token }} disabled={loading || busy || !recovery.abort}>Abort…</Button>
        {#if recovery.skip}<Button variant="ghost" onclick={() => confirming = { decision: 'skip', token }} disabled={loading || busy}>Skip commit…</Button>{/if}
        <Button variant="primary" onclick={() => recover('continue')} disabled={loading || busy || !recovery.continue}>{busy ? 'Working…' : merging ? 'Commit merge' : 'Continue'}</Button>
      </div>
    {/if}
  {:else}
    <Verdict tone="ok">No Git operation is in progress</Verdict>
  {/if}
</section>

{#if confirming}
  {@const decision = confirming.decision}
  {@const choice = confirmations[decision]}
  <Modal title={decision === 'abort' ? `Abort ${current?.operation}` : 'Skip commit'} subtitle={context} size="sm" bind:open={() => true, next => { if (!next) confirming = undefined; }} {busy}>
    <Verdict tone="danger" note={choice.detail}>{choice.verdict}</Verdict>
    {#if current?.conflicts.some(file => hasConflictDraft(checkoutStore.id, file))}
      <p>This also discards unstaged conflict drafts for this operation.</p>
    {/if}
    {#if current?.recovery?.paths?.length}
      <ul class="confirm-list" aria-label="Tracked changes">
        {#each current.recovery.paths as file}<li><code>{file}</code></li>{/each}
      </ul>
    {/if}
    {#snippet footer()}
      <Button onclick={() => confirming = undefined} disabled={busy}>Cancel</Button>
      <Button variant="danger" onclick={() => recover(decision)} disabled={busy || loading}>{choice.title}</Button>
    {/snippet}
  </Modal>
{/if}

<style>
  .recovery-panel { width: min(640px, 100%); min-width: 0; margin: 0 auto; padding: 32px 24px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-content: start; overflow: auto; overflow-wrap: anywhere; }
  header h2 { font-size: 15px; font-weight: 600; }
  header p { margin-top: 2px; color: var(--color-muted); font-size: 12px; }
  header strong, header code { color: var(--color-text); }
  summary { cursor: pointer; color: var(--color-accent); }
  details .confirm-list { margin-top: 6px; max-height: 32vh; }
  .confirm-list { overflow: auto; overflow-wrap: anywhere; }
  .recovery-panel .confirm-list { min-height: 40px; }
  .recovery-panel > .confirm-list li { padding: 0; }
  .resolve { width: 100%; padding: 9px 10px; display: flex; align-items: center; justify-content: space-between; gap: 14px; text-align: left; }
  .resolve:hover, .resolve:focus-visible { background: var(--color-selection); }
  .resolve span { color: var(--color-accent); flex: none; }
  .recovery-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
</style>
