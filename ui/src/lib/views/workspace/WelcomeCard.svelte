<script lang="ts">
  import { FolderGit2, FolderOpen, GitFork, Play } from '@lucide/svelte';
  import { onDestroy, tick } from 'svelte';
  import Button from '../../components/ui/Button.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';

  /** The sample needs one folder path, so it is asked for in place rather than in a dialog. */
  let { onopen, onclone, begincheckout }: { onopen: () => void; onclone: () => void; begincheckout: () => (id: string) => void } = $props();
  let sampling = $state(false);
  let destination = $state('');
  let busy = $state(false);
  let error = $state('');
  let field = $state<HTMLInputElement>();
  let live = true;
  onDestroy(() => { live = false; });

  async function showSample() {
    begincheckout();
    sampling = true;
    await tick();
    field?.focus();
  }
  async function createSample(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !destination.trim()) return;
    const finish = begincheckout();
    busy = true;
    error = '';
    try {
      const result = await workspaceStore.action('sample', destination) as unknown as { id: string };
      if (live) finish(result.id);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally { busy = false; }
  }
</script>

<section id="welcome" class="launcher-welcome" aria-labelledby="welcome-heading">
  <div class="welcome-icon" aria-hidden="true"><FolderGit2 size={28} strokeWidth={1.5} /></div>
  <h2 id="welcome-heading">Open a Git repository</h2>
  <p>Your recent repositories will appear here.</p>
  <div class="welcome-actions">
    <Button id="welcome-open" variant="primary" onclick={onopen}>
      {#snippet icon()}<FolderOpen size={15} />{/snippet}
      Open repository…
    </Button>
    <Button id="welcome-clone" onclick={onclone}>
      {#snippet icon()}<GitFork size={15} />{/snippet}
      Clone repository…
    </Button>
    <Button id="welcome-sample" onclick={showSample} disabled={sampling}>
      {#snippet icon()}<Play size={14} />{/snippet}
      Try a sample…
    </Button>
  </div>
  {#if sampling}
    <form class="sample-form" aria-label="Try a sample repository" onsubmit={createSample}>
      <label>New sample folder
        <input bind:this={field} bind:value={destination} placeholder="/path/to/branchwork-sample" required disabled={busy}
          onkeydown={(event) => { if (event.key === 'Escape' && !busy) { event.preventDefault(); sampling = false; error = ''; } }} />
      </label>
      <p class="hint">Example history, a branch and a working-tree change, with its own Git identity.</p>
      {#if error}<p class="sample-error" role="alert">{error}</p>{/if}
      <div class="sample-actions">
        <Button onclick={() => { sampling = false; error = ''; }} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || !destination.trim()}>{busy ? 'Creating…' : 'Create sample'}</Button>
      </div>
    </form>
  {/if}
</section>

<style>
  .launcher-welcome {
    display: grid;
    min-height: 320px;
    align-content: center;
    justify-items: center;
    gap: 8px;
    padding: 24px 16px;
    text-align: center;
  }
  .welcome-icon {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    margin-bottom: 6px;
    border: 1px solid var(--color-line-strong);
    border-radius: 12px;
    background: var(--color-raised);
    color: var(--color-accent);
  }
  h2 { font-size: 20px; line-height: 1.3; }
  p { color: var(--color-muted); }
  .sample-form { display: grid; gap: 8px; width: min(420px, 100%); margin-top: 14px; text-align: left; }
  .sample-form label { display: grid; gap: 4px; font-size: 12px; color: var(--color-muted); }
  .sample-form .hint { font-size: 12px; }
  .sample-error { color: var(--color-red); font-size: 12px; white-space: pre-wrap; }
  .sample-actions { display: flex; justify-content: flex-end; gap: 8px; }
  .welcome-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 10px; }
</style>
