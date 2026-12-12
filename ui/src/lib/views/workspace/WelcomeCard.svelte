<script lang="ts">
  import { FolderGit2, FolderOpen, GitFork, Play } from '@lucide/svelte';
  import Button from '../../components/ui/Button.svelte';

  let { onopen, onclone, onsample }: { onopen: () => void; onclone: () => void; onsample: () => void } = $props();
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
    <Button id="welcome-sample" onclick={onsample}>
      {#snippet icon()}<Play size={14} />{/snippet}
      Try a sample…
    </Button>
  </div>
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
  .welcome-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 10px; }
</style>
