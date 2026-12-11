<script lang="ts">
  import Button from '../../components/ui/Button.svelte';
  let { onopen, onclone, onsample }: { onopen: () => void; onclone: () => void; onsample: () => void } = $props();
</script>
<section id="welcome" class="welcome-card"><h2>No saved repositories</h2><p>Open an existing checkout, clone a repository, or explore a local sample.</p><div><Button id="welcome-open" variant="primary" onclick={onopen}>Open repository…</Button><Button id="welcome-clone" onclick={onclone}>Clone repository…</Button><Button id="welcome-sample" onclick={onsample}>Try a sample…</Button></div></section>
