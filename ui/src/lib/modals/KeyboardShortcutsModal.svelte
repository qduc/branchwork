<script lang="ts">
  import Modal from '../components/ui/Modal.svelte';
  let { open = $bindable(false) }: { open?: boolean } = $props();
  const shortcuts = [
    ['Switch repository', '⌘K / Ctrl+K'],
    ['Find action', '⌘ / Ctrl+Shift+P'],
    ['Custom shortcuts outside text fields', 'Alt+Shift+letter'],
    ['Back / Forward', 'Alt+← / Alt+→'],
    ['Switch to previous branch', 'Alt+P'],
    ['Stage or unstage focused file', 'Space'],
    ['Reset focused splitter', 'Enter'],
    ['Focus search', '/'],
    ['Move through commits or files', '↑ / ↓'],
    ['Focus changed files from log', '→'],
    ['Return to log from files', '←'],
    ['Open focused file diff', 'Enter'],
    ['Next / previous change in diff', 'F7 / Shift+F7'],
    ['Next / previous commit file', 'F8 / Shift+F8'],
    ['Find in focused diff', '⌘F / Ctrl+F'],
    ['Pin diff preview', '⌘Enter / Ctrl+Enter'],
    ['Switch focused diff tab', '← / →'],
    ['Close focused diff tab', 'Delete'],
    ['Object context menu', 'Shift+F10'],
    ['Close dialog or diff', 'Esc'],
    ['Keyboard shortcuts', '?']
  ];
</script>
<Modal title="Keyboard shortcuts" bind:open size="sm" popover={true}><dl class="shortcut-list">{#each shortcuts as [label, key]}<div><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>{/each}</dl></Modal>
