<script lang="ts">
  import { readSetting } from '../stores/storage';
  import Modal from '../components/ui/Modal.svelte';
  import { isNative } from '../api/transport';
  import { commands, readToolbar, settingsKey } from '../views/checkout/commands';

  let { open = $bindable(false) }: { open?: boolean } = $props();
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = apple ? '⌘' : 'Ctrl+';
  let filter = $state('');
  let list: HTMLDivElement;
  const groups = $derived.by(() => {
    if (!open) return [];
    const { keys } = readToolbar(readSetting(settingsKey));
    return [
      { title: 'Navigation', items: [
        ...(window.__BRANCHWORK_FILE_MENU__ ? [['File menu', 'Alt+F / F10']] : []),
        ...(isNative() ? [['Open repository folder', mod + 'O']] : []),
        ['Switch repository', mod + 'K'],
        ['Find action', mod + 'Shift+P'],
        ['Back / forward', 'Alt+← / Alt+→'],
        ['Switch to previous branch', 'Alt+P'],
        ['Focus search', '/'],
        ['Clear the focused list filter', 'Esc'],
        ['Object context menu', 'Shift+F10'],
        ['Resize focused splitter', 'Arrow keys'],
        ['Move focused splitter to either limit', 'Home / End'],
        ['Reset focused splitter', 'Enter or Space'],
        ['Leave a dialog or editor', 'Esc'],
        ['Keyboard shortcuts', '?'],
      ] },
      { title: 'Log and Local Changes', items: [
        ['Move through commits or files', '↑ / ↓'],
        ['Move a screen in the log', 'Page Up / Page Down'],
        ['Select a commit for batch actions', mod + 'Space'],
        ['Select commits on this page (up to 50)', mod + 'A'],
        ['Extend a checked commit range', 'Shift+Enter'],
        ['Focus changed files from log', '→ or Enter'],
        ['Return to log from files', '←'],
        ['Open focused commit file', 'Enter'],
        ['Expand local file diff', 'F4'],
        ['Select visible files in group', mod + 'A'],
        ['Stage or unstage focused files', 'Space'],
      ] },
      { title: 'Diff editor', items: [
        ['Next / previous change', 'F7 / Shift+F7'],
        ['Next / previous file in a commit, comparison or stash', 'F8 / Shift+F8'],
        ['Find in focused diff', mod + 'F'],
        ['Pin diff preview', mod + 'Enter'],
        ['Switch editor tabs from the tab strip', '← / →'],
        ['Close focused editor tab', apple ? 'Delete / Forward Delete' : 'Delete'],
      ] },
      { title: 'Custom shortcuts outside text fields', items: commands
        .filter(command => keys[command.id])
        .map(command => [command.label, 'Alt+Shift+' + keys[command.id]]) },
    ];
  });
  const matching = $derived(groups.map(({ title, items }) => ({
    title, items: items.filter(([name, key]) =>
      (title + ' ' + name + ' ' + key).toLowerCase().includes(filter.trim().toLowerCase())),
  })).filter(group => group.items.length));

  function scroll(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = new Map([['ArrowDown', 30], ['ArrowUp', -30], ['PageDown', list.clientHeight], ['PageUp', -list.clientHeight]]).get(event.key);
    if (step) {
      event.preventDefault();
      list.scrollTop += step;
    }
  }
</script>

<Modal title="Keyboard shortcuts" bind:open size="sm" popover={true}>
  <input type="search" aria-label="Filter shortcuts" placeholder="Search by action or key"
    bind:value={filter} oninput={() => list.scrollTop = 0} onkeydown={scroll} />
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (the scroll region needs native keyboard access) -->
  <div class="shortcuts" role="region" aria-label="Shortcut list" tabindex="0" bind:this={list}>
    {#each matching as group}
      <section>
        <h3>{group.title}</h3>
        <dl>
          {#each group.items as [name, key]}
            <div><dt>{name}</dt><dd><kbd>{key}</kbd></dd></div>
          {/each}
        </dl>
      </section>
    {:else}
      <p class="empty-inline" role="status">No matching shortcuts</p>
    {/each}
  </div>
  <p class="muted">Right-click a command in Find action to assign a shortcut.</p>
</Modal>

<style>
  .shortcuts { max-height:min(380px,calc(100dvh - 186px)); overflow:auto; padding-right:10px }
  section + section { margin-top:14px }
  h3 { margin-bottom:3px; font-size:12px; font-weight:600; color:var(--color-muted) }
  dl > div { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:4px 0 }
  dd { flex:none }
  p { font-size:12px }
</style>
