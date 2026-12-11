<script lang="ts">
  import Modal from '../components/ui/Modal.svelte'; import Button from '../components/ui/Button.svelte'; import SearchInput from '../components/ui/SearchInput.svelte';
  import { BranchworkClient } from '../api/client'; import { checkoutStore } from '../stores/checkout.svelte'; import { toasts } from '../stores/toast.svelte'; import type { BackupListResponse } from '../types/git';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  let data = $state<BackupListResponse | null>(null); let query = $state(''); let page = $state(0); let loading = $state(false); let busy = $state(false); let error = $state('');
  const client = $derived(new BranchworkClient(checkoutStore.id));
  $effect(() => { if (open) void load(); });
  async function load(next = page) { loading = true; error = ''; try { data = await client.getBackups(next, query); page = data.page ?? next; } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { loading = false; } }
  async function restore(id: string) {
    busy = true; error = '';
    try {
      const plan = await client.reset({ mode: 'keep', ref: id });
      await client.reset({ mode: 'keep', ref: id, token: plan.token }, '');
      open = false; await checkoutStore.refresh(); toasts.notify('Reset to backup completed.', 'success');
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { busy = false; }
  }
</script>
<Modal title="History backups" subtitle="Previous branch tips saved during history rewrites." size="lg" bind:open busy={loading || busy} {error}>
  <SearchInput bind:value={query} label="Find history backups" /><Button onclick={() => load(0)} disabled={loading}>Search</Button>
  <div class="workflow-list">{#each data?.backups ?? [] as backup}<section><strong>{backup.subject || '(no commit message)'}</strong><small><code>{backup.id.slice(0,12)}</code></small><Button variant="danger" onclick={() => restore(backup.id)} disabled={busy}>Reset to this backup…</Button></section>{:else}<p class="empty-inline">{loading ? 'Loading…' : 'No history backups yet.'}</p>{/each}</div>
  <div class="inline"><Button onclick={() => load(Math.max(0, page - 1))} disabled={loading || page === 0}>Previous</Button><Button onclick={() => load(page + 1)} disabled={loading || !data || page + 1 >= (data.pages ?? 1)}>Next</Button></div>
  {#snippet footer()}<Button onclick={() => open = false}>Close</Button>{/snippet}
</Modal>
