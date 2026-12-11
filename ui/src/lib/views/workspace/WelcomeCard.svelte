<script lang="ts">
  import Button from '../../components/ui/Button.svelte';
  let { onadd, onsample }: { onadd: () => void; onsample: () => void } = $props();
</script>
<section id="welcome" class="welcome-card"><h2>No saved repositories</h2><p>Open an existing checkout, clone a repository, or explore a local sample.</p><div><Button id="welcome-open" variant="primary" onclick={onadd}>Open repository…</Button><Button id="welcome-clone" onclick={onadd}>Clone repository…</Button><Button id="welcome-sample" onclick={onsample}>Try a sample…</Button></div></section>
