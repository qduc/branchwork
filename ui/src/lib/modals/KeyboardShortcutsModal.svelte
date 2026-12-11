<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  const shortcuts = [['Switch repository','⌘K / Ctrl+K'],['Search','/'],['Local changes','G then C'],['History','G then H'],['Close dialog','Esc'],['Context menu','Shift+F10'],['Keyboard shortcuts','?']];
</script>
<Modal title="Keyboard shortcuts" bind:open size="sm"><dl class="shortcut-list">{#each shortcuts as [label, key]}<div><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>{/each}</dl></Modal>
