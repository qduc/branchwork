<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client';
  import { checkoutStore } from '../stores/checkout.svelte';
  import { toasts } from '../stores/toast.svelte';
  let { open = $bindable(false), kind, title, size = 'md' }: { open?: boolean; kind: string; title: string; size?: 'sm' | 'md' | 'lg' | 'xl' | 'fullscreen' } = $props();
  let data = $state<Record<string, unknown>>({});
  let query = $state('');
  let text = $state('');
  let busy = $state(false);
  let error = $state('');
  let selected = $state<string[]>([]);
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load() {
    error = '';
    try {
      if (kind === 'tags') data = await client.tags();
      else if (kind === 'stashes') data = { stashes: await client.stashes() };
      else if (kind === 'worktrees') data = { worktrees: await client.worktrees() };
      else if (kind === 'compare' || kind === 'divergence') data = await client.compare({ from: checkoutStore.activeCommit?.id ?? 'HEAD', to: checkoutStore.status?.branch ?? 'HEAD' });
      else if (kind === 'tree' || kind === 'line-inspection') data = await client.inspect({ op: kind === 'tree' ? 'tree' : 'blame', ref: checkoutStore.activeCommit?.id ?? 'HEAD', path: checkoutStore.selectedFile });
      else if (kind === 'reset') data = await client.reset({ target: text || 'HEAD' }) as unknown as Record<string, unknown>;
      else if (kind === 'backups') data = await client.getBackups() as unknown as Record<string, unknown>;
      else if (kind === 'rewrite') data = await client.rewrite({ op: kind, at: checkoutStore.activeCommit?.id });
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
  }
  async function apply(action?: string) {
    busy = true; error = '';
    try {
      if (kind === 'reset') await client.reset({ mode: data.mode ?? 'mixed', ref: text || 'HEAD', token: data.token }, '');
      else if (kind === 'discard' && checkoutStore.status) {
        await new BranchworkClient(checkoutStore.id).postPublic('discard-unstaged', {
          mode: 'apply', tree: checkoutStore.status.tree, head: checkoutStore.status.head, currentRef: checkoutStore.status.currentRef
        }, JSON.stringify(selected));
      }
      else if (kind === 'compare' || kind === 'tree' || kind === 'line-inspection' || kind === 'divergence' || kind === 'folder-filter') { open = false; return; }
      else if (kind === 'stashes') await client.stashes({ op: action ?? 'preview', ref: selected[0], token: checkoutStore.status?.tree });
      else if (kind === 'tags') {
        if (!text.trim()) throw new Error('Enter a tag name.');
        const reference = checkoutStore.activeCommit?.id ?? 'HEAD';
        const [state, revision] = await Promise.all([
          client.runAction<{ head: string; currentRef: string }>('state'),
          client.runAction<{ oid: string }>('resolve', { ref: reference })
        ]);
        await client.runAction('tag', {
          ref: reference,
          oid: revision.oid,
          head: state.head,
          currentRef: state.currentRef
        }, text.trim());
      }
      else if (kind === 'worktrees') await client.runAction(`worktree-${action ?? 'add'}`, { target: text });
      else await client.rewrite({ op: kind, action, target: text, items: selected, token: checkoutStore.status?.tree }, JSON.stringify({ items: selected, message: text }));
      open = false; await checkoutStore.refresh(); toasts.notify(`${title} completed.`, 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
  function listRows(): Array<{ id: string; name: string; detail?: string }> {
    const entries = (data.tags ?? data.stashes ?? data.worktrees ?? data.backups ?? data.commits ?? data.files ?? data.entries ?? data) as unknown;
    if (Array.isArray(entries)) return entries.map(value => typeof value === 'string' ? { id: value, name: value } : { id: String(value.ref ?? value.name ?? value.path ?? value.id ?? ''), name: String(value.subject ?? value.name ?? value.path ?? value.id ?? ''), detail: String(value.branch ?? value.path ?? '') });
    return [];
  }
</script>
<Modal {title} subtitle={`${checkoutStore.status?.repo} · ${checkoutStore.status?.branch}`} bind:open {busy} {error} {size}>
  {#if ['tags','stashes','worktrees','backups','autosquash','rebase','batch','tree','divergence'].includes(kind)}<SearchInput bind:value={query} label={`Search ${title}`} /><div class="workflow-list">{#each listRows().filter(row => `${row.name} ${row.detail ?? ''}`.toLowerCase().includes(query.toLowerCase())) as row}<label><input type="checkbox" bind:group={selected} value={row.id} /><span><strong>{row.name}</strong>{#if row.detail}<small>{row.detail}</small>{/if}</span></label>{:else}<p class="empty-inline">{Object.keys(data).length ? 'No matching items.' : 'Loading…'}</p>{/each}</div>{/if}
  {#if ['tags','worktrees','reset','folder-filter','line-inspection','compare'].includes(kind)}<label>{kind === 'tags' ? 'Tag name' : kind === 'worktrees' ? 'Worktree path' : kind === 'reset' ? 'Target revision' : kind === 'folder-filter' ? 'Folder path' : kind === 'compare' ? 'Compare revisions' : 'Line range'}<input bind:value={text} placeholder={kind === 'compare' ? 'base...head' : ''} /></label>{/if}
  {#if kind === 'discard' || kind === 'patch'}<p>Select one or more changed paths below.</p><div class="workflow-list">{#each checkoutStore.changedFiles as file}<label><input type="checkbox" bind:group={selected} value={file.path} /><span>{file.path}</span></label>{/each}</div>{/if}
  {#if kind === 'batch' || kind === 'autosquash' || kind === 'rebase'}<div class="sequence-note">Drag or move entries to reorder; the final sequence is sent atomically to Git.</div><textarea bind:value={text} aria-label="Rewrite message" placeholder="Optional commit message"></textarea>{/if}
  {#if kind === 'compare'}<pre class="workflow-preview">{JSON.stringify(data, null, 2)}</pre>{/if}
  {#if kind === 'tree' || kind === 'line-inspection'}<pre class="workflow-preview">{JSON.stringify(data, null, 2)}</pre>{/if}
  {#snippet footer()}<Button onclick={() => open = false} disabled={busy}>Cancel</Button>{#if ['stashes'].includes(kind)}<Button onclick={() => apply('drop')} disabled={busy || !selected.length} variant="danger">Drop</Button><Button onclick={() => apply('apply')} disabled={busy || !selected.length}>Apply</Button>{/if}<Button variant={['discard','reset','cleanup'].includes(kind) ? 'danger' : 'primary'} onclick={() => apply()} disabled={busy}>{busy ? 'Working…' : kind === 'reset' ? 'Reset' : kind === 'discard' ? 'Discard' : 'Apply'}</Button>{/snippet}
</Modal>
