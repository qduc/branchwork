<script lang="ts">
  import { readSetting, saveSetting } from '../../stores/storage';
  import { tick } from 'svelte';
  import { Search, Settings2, PanelsTopLeft, ChevronUp, ChevronDown } from '@lucide/svelte';
  import ActionContextMenu from '../../components/ui/ActionContextMenu.svelte';
  import { tracking } from '../../stores/tracking.svelte';
  import { checkoutStore as store } from '../../stores/checkout.svelte';
  import { toasts } from '../../stores/toast.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import { commands, commandTerms, readToolbar, settingsKey, type CommandId } from './commands';
  let { run, diffAvailable, searchAvailable = true }: {
    run: (id: CommandId) => void;
    diffAvailable: boolean;
    searchAvailable?: boolean;
  } = $props();
  let config = $state(readToolbar(readSetting(settingsKey)));
  let beforeReset = $state<string>();
  let editing = $state(false);
  let searching = $state(false);
  let query = $state('');
  let chosen = $state(0);
  let shortcutCommand = $state<CommandId>();
  let assigningShortcut = $state(false);
  const shortcutTarget = $derived(commands.find(command => command.id === shortcutCommand));
  const counts = $derived(tracking.counts);
  let results: HTMLDivElement;
  const ordered = $derived(config.order.map(id => commands.find(command => command.id === id)!));
  const matches = $derived.by(() => {
    const input = query.trim().toLowerCase();
    if (!input) return ordered;
    // Accept Git-prefixed searches and labels copied from menus.
    const text = input.replace(/^git\s+/, '').replace(/(?:…|\.\.\.)$/, '').trim();
    if (!text) return [];
    const terms = text.split(/\s+/);
    const matches = ordered.filter(({ id, label }) => {
      const words = label.toLowerCase() + ' ' + (commandTerms[id] ?? '');
      return terms.every(term => words.includes(term));
    });
    // Prefer a direct name even if the user has moved that action down the toolbar.
    const rank = (label: string) => label === text ? 0 : label.includes(text) ? 1 : 2;
    return matches.sort((a, b) => rank(a.label.toLowerCase()) - rank(b.label.toLowerCase()));
  });
  const visible = $derived(ordered.filter(command => !config.hidden.includes(command.id)));

  function reason(id: CommandId) {
    const operation = store.action?.operation;
    if (id === 'save-stash') return store.stashUnavailable;
    if (id === 'recovery' && !operation) return 'No interrupted operation';
    if (id === 'diff' && !diffAvailable) return 'Select a commit or changed file first';
    if (id === 'search' && !searchAvailable) return 'Open Log or Local Changes first';
    if (['merge', 'network:pull', 'network:push', 'commit'].includes(id)) {
      if (!store.status) return 'Waiting for repository status';
      if (operation) return 'Finish the current operation first';
      if (store.busy || store.progress?.state === 'active') return 'Another Git operation is running';
      if (id !== 'commit' && !store.status.currentRef) return 'Check out a branch first';
    }
    return '';
  }
  function shortcut(id: CommandId) {
    return config.keys[id] ? 'Alt+Shift+' + config.keys[id] : '';
  }
  async function execute(id: CommandId) {
    const blocked = reason(id);
    if (blocked) { toasts.notify(blocked); return; }
    if (searching) {
      searching = false;
      await tick();
    }
    if (id === 'customize') editing = true;
    else run(id);
  }
  function palette() {
    query = '';
    chosen = 0;
    searching = true;
  }
  function keyboard(event: KeyboardEvent) {
    if (store.error || event.defaultPrevented || event.isComposing || document.querySelector('[role=dialog],.diff-overlay,.context-menu')) return;
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyP') {
      event.preventDefault();
      palette();
    } else if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && /^Key[A-Z]$/.test(event.code)) {
      const match = commands.find(c => config.keys[c.id] === event.code.slice(3));
      if (match && !(event.target instanceof Element && event.target.closest('textarea,input,select,[contenteditable]'))) {
        event.preventDefault();
        if (!event.repeat) void execute(match.id);
      }
    }
  }
  function navigate(event: KeyboardEvent) {
    if (!matches.length || event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      void execute(matches[chosen].id);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      chosen = (chosen + matches.length + (event.key === 'ArrowUp' ? -1 : 1)) % matches.length;
      void tick().then(() => results?.querySelectorAll('.context-trigger > button')[chosen]?.scrollIntoView?.({ block: 'nearest' }));
    }
  }
  function shortcutItems(id: CommandId) {
    return [{ label: 'Assign shortcut…', action: () => {
      shortcutCommand = id;
      assigningShortcut = true;
    } }];
  }
  function assignShortcut(id: CommandId, key: string) {
    if (key && Object.entries(config.keys).some(([other, value]) => other !== id && value === key)) return;
    if (key) config.keys[id] = key;
    else delete config.keys[id];
    save();
  }
  function save() {
    beforeReset = undefined;
    saveSetting(settingsKey, JSON.stringify(config));
  }
  function resetToolbar() {
    const saved = JSON.stringify(config);
    config = readToolbar(beforeReset);
    const undoing = !!beforeReset;
    save();
    if (!undoing) beforeReset = saved;
  }
  async function move(index: number, step: number, button: HTMLButtonElement) {
    const order = config.order;
    [order[index], order[index + step]] = [order[index + step], order[index]];
    save();
    await tick();
    const target = button.disabled ? button.parentElement?.querySelector('button:not(:disabled)') : button;
    if (target instanceof HTMLElement) target.focus();
  }
</script>

<svelte:window onkeydown={keyboard} />
<div class="command-strip" role="group" aria-label="Git actions" oncontextmenu={(event) => {
  if (event.defaultPrevented) return;
  event.preventDefault();
  editing = true;
}}>
  <div class="daily" class:compact={config.iconsOnly}>
    {#each visible as command (command.id)}
      {@const network = command.id === 'network:pull' || command.id === 'network:push'}
      {@const count = command.id === 'network:pull' ? counts?.behind : command.id === 'network:push' ? counts?.ahead : command.id === 'commit' ? store.status?.stagedCount : undefined}
      {@const unit = command.id === 'commit' ? 'staged' : command.id === 'network:pull' ? 'incoming' : 'outgoing'}
      {@const label = count === undefined ? command.label : `${command.label} ${count} ${unit}`}
      {@const blocked = reason(command.id)}
      {@const detail = network
        ? [tracking.destination, count === undefined ? 'Tracking unknown' : 'At last fetch'].filter(Boolean).join(' · ') : ''}
      <ActionContextMenu label={command.label} items={shortcutItems(command.id)}>
        <button aria-label={label} data-command={command.id} aria-disabled={!!blocked}
          aria-keyshortcuts={['Shift+F10', shortcut(command.id)].filter(Boolean).join(' ')}
          aria-describedby={blocked || detail ? 'hint-' + command.id : undefined}
          title={blocked || [label, detail, shortcut(command.id)].filter(Boolean).join(' · ')}
          onfocus={({ currentTarget }) => {
            if (currentTarget.matches(':focus-visible')) currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          }}
          onclick={() => execute(command.id)}>
          <command.icon size={15} /><span>{command.label}</span>
          {#if network || command.id === 'commit'}<small class:quiet={!count}>{count ?? '–'}</small>{/if}
        </button>
      </ActionContextMenu>
      {#if blocked || detail}<span hidden id={'hint-' + command.id}>{blocked || detail}</span>{/if}
    {/each}
  </div>
  <IconButton label="Find action (Ctrl/⌘+Shift+P)" onclick={palette}><Search size={15}/></IconButton>
  {#if config.hidden.includes('layout')}
    <ActionContextMenu label="Workspace layout" items={shortcutItems('layout')}>
      <IconButton label="Workspace layout" onclick={() => execute('layout')}><PanelsTopLeft size={15}/></IconButton>
    </ActionContextMenu>
  {/if}
  {#if config.hidden.includes('customize')}
    <IconButton label="Customize toolbar" onclick={() => editing = true}><Settings2 size={15}/></IconButton>
  {/if}
</div>
<Modal title="Find action" bind:open={searching} size="sm" popover={true}>
  <input type="search" aria-label="Find action" placeholder="Search actions" bind:value={query}
    oninput={() => chosen = 0} onkeydown={navigate} aria-controls="action-results" aria-activedescendant={matches.length ? 'command-' + chosen : undefined} />
  <div id="action-results" class="results" bind:this={results}>
    {#each matches as command, i}
      <ActionContextMenu label={command.label} items={shortcutItems(command.id)}>
        <button id={'command-' + i} class:chosen={i === chosen} aria-disabled={!!reason(command.id)}
          aria-keyshortcuts="Shift+F10" onfocus={() => chosen = i} onclick={() => execute(command.id)}>
          <command.icon size={15} />{command.label}
          <small>{reason(command.id) || shortcut(command.id)}</small>
        </button>
      </ActionContextMenu>
    {:else}<p role="status" class="empty-inline">No matching actions</p>{/each}
  </div>
</Modal>
<Modal title="Customize toolbar" bind:open={editing} popover={true}>
  <label class="checkbox"><input type="checkbox" checked={config.iconsOnly} onchange={event => { config.iconsOnly = event.currentTarget.checked; save(); }} /> Icons only</label>
  <div class="settings">
    {#each ordered as command, i (command.id)}
      <div class="setting">
        <label class="checkbox"><input type="checkbox" checked={!config.hidden.includes(command.id)} onchange={event => {
          config.hidden = event.currentTarget.checked ? config.hidden.filter(id => id !== command.id) : [...config.hidden, command.id];
          save();
        }} />{command.label}</label>
        {@render shortcutSelect(command)}
        <IconButton label={'Move ' + command.label + ' up'} disabled={!i} onclick={event => move(i, -1, event.currentTarget as HTMLButtonElement)}><ChevronUp size={15}/></IconButton>
        <IconButton label={'Move ' + command.label + ' down'} disabled={i === ordered.length - 1} onclick={event => move(i, 1, event.currentTarget as HTMLButtonElement)}><ChevronDown size={15}/></IconButton>
      </div>
    {/each}
  </div>
  {#snippet footer()}
    <button class="button md" onclick={resetToolbar}>{beforeReset ? 'Undo reset' : 'Reset toolbar and shortcuts'}</button>
    <button class="button md primary" onclick={() => editing = false}>Done</button>
  {/snippet}
</Modal>

<Modal title={shortcutTarget ? 'Shortcut for ' + shortcutTarget.label : 'Assign shortcut'}
  bind:open={assigningShortcut} size="sm" popover={true}>
  {#if shortcutTarget}
    <label>Keyboard shortcut
      {@render shortcutSelect(shortcutTarget)}
    </label>
  {/if}
  {#snippet footer()}
    <button class="button md primary" onclick={() => assigningShortcut = false}>Done</button>
  {/snippet}
</Modal>

{#snippet shortcutSelect(command: typeof commands[number])}
  <select aria-label={'Shortcut for ' + command.label} value={config.keys[command.id] ?? ''}
    onchange={event => assignShortcut(command.id, event.currentTarget.value)}>
    <option value="">No shortcut</option>
    {#each 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('') as key}
      <option value={key} disabled={Object.values(config.keys).includes(key) && config.keys[command.id] !== key}>Alt+Shift+{key}</option>
    {/each}
  </select>
{/snippet}

<style>
  .command-strip, .daily, .daily button, .results button, .setting { display:flex; align-items:center; gap:4px }
  .command-strip { container:commands / inline-size; flex:1; min-width:0; margin-inline:8px; border-left:1px solid var(--color-line-strong); padding-left:8px }
  .daily { min-width:0; overflow:auto; scrollbar-width:thin }
  /* Scroll extra commands as whole targets, including their labels and counts. */
  .daily button { flex:none }
  .daily button, .results button { gap:6px; border-radius:4px; white-space:nowrap; height:26px; padding:0 7px; font-size:12px }
  .daily button:hover:not([aria-disabled=true]),.results button:hover:not([aria-disabled=true]),.chosen { background:var(--color-selection) }
  .daily button[data-command="network:pull"] :global(svg) { color:var(--color-accent) }
  .daily button[data-command="network:push"] :global(svg), .daily button[data-command="commit"] :global(svg) { color:var(--color-green) }
  :is(.daily, .results) button[aria-disabled=true] { opacity:.5 }
  .daily small { line-height:16px }
  .results, .settings { max-height:50vh; overflow:auto }
  .results button { width:100%; height:32px; text-align:left }
  .results small { margin-left:auto; white-space:normal }
  .setting { min-height:36px }
  .setting label { flex:1; color:var(--color-text); font-size:13px }
  .setting select { min-height:26px; padding-block:2px; font-size:12px }
  .compact button span { display:none }
  @container commands (max-width:680px) {
    .daily button { min-width:24px; padding-inline:4px; gap:4px }
  }
  /* Keep the count labels until the three named actions no longer fit. */
  @container commands (max-width:610px) { .daily button:not(:has(small)) span { display:none } }
  @container commands (max-width:490px) {
    .daily { gap:2px }
    .daily button { gap:2px }
    .daily button span { display:none }
  }
  @media (max-width:850px) { .command-strip { margin:0; padding-left:3px; gap:1px } }
  @media (max-width:630px) {
    .command-strip { flex-basis:75%; border:0; padding:0 }
  }
  @container commands (max-width:360px) { .daily small { display:none } }
</style>
