<script lang="ts">
  import { tick } from 'svelte';
  import Button from '../components/ui/Button.svelte';
  import Modal from '../components/ui/Modal.svelte';
  import {
    preferences,
    type DiffLayout,
    type LayoutPreset,
    type LayoutView,
    type LogColumn,
    type RowDensity,
  } from '../stores/preferences.svelte';

  let {
    open = $bindable(false), checkoutId, view, sidebarVisible, narrow = false, onview,
  }: {
    open?: boolean;
    checkoutId: string;
    view?: LayoutView;
    sidebarVisible?: boolean;
    narrow?: boolean;
    onview: (view: LayoutView) => void;
  } = $props();

  const presets: LayoutPreset[] = ['Review', 'Commit', 'History', 'Compact'];
  const columns: [LogColumn, string][] = [['author', 'Author'], ['date', 'Date'], ['hash', 'Hash']];
  const panes = [
    ['history', 'Commit log width'],
    ['commit-details', 'Commit files height'],
    ['changes', 'Local changes list width'],
  ];
  const sidebar = $derived(sidebarVisible ?? !preferences.drawerCollapsed);
  let result = $state('');
  let error = $state('');
  let name = $state('');
  let selectedName = $state('');
  let deleting = $state('');
  let layoutName: HTMLInputElement;
  let savedLayouts: HTMLSelectElement;
  const cancelId = $props.id();
  const names = $derived(preferences.customLayoutNames(checkoutId));
  const selected = $derived(names.includes(selectedName) ? selectedName : names[0] ?? '');


  function edit(settings: Parameters<typeof preferences.editLayout>[1]) {
    preferences.editLayout(checkoutId, { drawerCollapsed: !sidebar, ...settings });
    deleting = '';
    result = '';
  }

  function apply(preset: LayoutPreset) {
    deleting = '';
    const next = preferences.applyLayoutPreset(checkoutId, preset);
    if (next && next !== view) onview(next);
    error = '';
    result = `${preset} layout applied.`;
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    deleting = '';
    const label = name.trim();
    const outcome = preferences.saveCustomLayout(checkoutId, label, view, !sidebar);
    result = '';
    if (outcome === 'duplicate' || outcome === 'invalid') {
      error = label ? 'A saved layout already uses this name.' : 'Enter a name for this layout.';
      return;
    }
    selectedName = label;
    name = '';
    error = outcome === 'temporary'
      ? 'Storage is full or unavailable. This layout will be lost when you reload or close this window.' : '';
    if (!error) result = `Saved “${label}”.`;
  }

  function load() {
    deleting = '';
    const next = preferences.loadCustomLayout(checkoutId, selected);
    if (next && next !== view) onview(next);
    error = '';
    result = `Loaded “${selected}”.`;
  }

  async function confirmRemoval() {
    deleting = selected;
    error = '';
    await tick();
    document.getElementById(cancelId)?.focus();
  }

  async function remove() {
    if (!deleting || deleting !== selected) return;
    const label = deleting;
    const outcome = preferences.deleteCustomLayout(checkoutId, label);
    deleting = '';
    error = outcome === 'temporary' ? 'Storage is full or unavailable. This layout may return when you reload.' : '';
    result = error ? '' : `Deleted “${label}”.`;
    await tick();
    (names.length ? savedLayouts : layoutName)?.focus();
  }

  function clearFeedback() {
    deleting = '';
    name = '';
    result = '';
    error = '';
  }

  $effect(() => {
    void checkoutId;
    clearFeedback();
    selectedName = '';
  });

  function resize(key: string, input: HTMLInputElement) {
    if (!input.validity.valid) {
      input.reportValidity();
      return;
    }
    const paneWidths = { ...preferences.paneWidths };
    if (input.value) paneWidths[key] = input.valueAsNumber;
    else delete paneWidths[key];
    edit({ paneWidths });
  }
</script>

<Modal title="Workspace layout" bind:open popover={true} {error} onclose={clearFeedback}>
  <fieldset>
    <legend>Task layouts</legend>
    <div class="choices">
      {#each presets as preset}
        <Button size="sm" onclick={() => apply(preset)}>{preset}</Button>
      {/each}
    </div>
  </fieldset>

  <div class="settings">
    <label>Row density
      <select value={preferences.rowDensity} onchange={(event) => edit({ rowDensity: event.currentTarget.value as RowDensity })}>
        <option value="compact">Compact</option>
        <option value="standard">Standard</option>
        <option value="relaxed">Relaxed</option>
      </select>
    </label>
    <label>Diff layout
      <select value={preferences.diffLayout} onchange={(event) => edit({ diffLayout: event.currentTarget.value as DiffLayout })}>
        <option value="auto">Auto</option>
        <option value="split">Split</option>
        <option value="unified">Unified</option>
      </select>
    </label>
  </div>
  <label class="checkbox">
    <input type="checkbox" checked={sidebar} onchange={(event) => edit({ drawerCollapsed: !event.currentTarget.checked })} />
    {narrow ? 'Show repository sidebar in wide windows' : 'Show repository sidebar'}
  </label>

  <fieldset>
    <legend>Commit log columns</legend>
    <div class="choices">
      {#each columns as [column, label]}
        <label class="checkbox">
          <input type="checkbox" checked={preferences.logColumns[column]} onchange={(event) => edit({
            logColumns: { ...preferences.logColumns, [column]: event.currentTarget.checked },
          })} />
          {label}
        </label>
      {/each}
    </div>
  </fieldset>

  <fieldset>
    <legend>Pane sizes in pixels</legend>
    <div class="settings">
      {#each panes as [key, label]}
        <label>{label}
          <input type="number" min="1" step="any" placeholder="Default" value={preferences.paneWidths[key]}
            onchange={(event) => resize(key, event.currentTarget)} />
        </label>
      {/each}
    </div>
  </fieldset>

  <fieldset>
    <legend>Saved layouts for this checkout</legend>
    <form class="choices" onsubmit={save}>
      <input bind:this={layoutName} aria-label="Layout name" placeholder="Layout name" required bind:value={name} />
      <button class="button sm" type="submit">Save layout</button>
    </form>
    <div class="choices">
      <select bind:this={savedLayouts} aria-label="Saved layouts" title={selected} disabled={!names.length} value={selected}
        onchange={(event) => { selectedName = event.currentTarget.value; deleting = ''; result = ''; }}>
        {#each names as savedName (savedName)}
          <option value={savedName}>{savedName}</option>
        {:else}
          <option value="">No saved layouts</option>
        {/each}
      </select>
      <Button size="sm" disabled={!selected} onclick={load}>Load layout</Button>
      <Button size="sm" disabled={!selected} onclick={confirmRemoval}>Delete layout</Button>
    </div>
  </fieldset>
  <div class="choices">
    <Button size="sm" disabled={!preferences.hasActiveLayout} onclick={() => {
      preferences.resetLayout(checkoutId);
      deleting = '';
      error = '';
      result = 'Personal defaults restored.';
    }}>Reset to personal defaults</Button>
  </div>

  {#snippet utility()}
    {#if deleting}
      <p class="result" role="status" title={deleting}>Delete “{deleting}”?</p>
    {:else}
      <p class="result" role="status" title={result}>{result || (preferences.hasActiveLayout ? 'Save this layout to use it again after restarting.' : 'Using personal defaults.')}</p>
    {/if}
  {/snippet}
  {#snippet footer()}
    {#if deleting}
      <Button id={cancelId} onclick={() => { deleting = ''; savedLayouts.focus(); }}>Cancel</Button>
      <Button variant="danger" onclick={remove}>Confirm deletion</Button>
    {:else}
      <Button onclick={() => { open = false; clearFeedback(); }}>Done</Button>
    {/if}
  {/snippet}
</Modal>

<style>
  fieldset { margin: 0; padding: 0; border: 0; min-width: 0 }
  legend { padding: 0; margin-bottom: 6px; font-size: 12px; font-weight: 600 }
  .choices { display: flex; flex-wrap: wrap; gap: 8px 12px }
  .choices > :is(input,select) { flex:1 1 130px }
  .settings { display: grid; grid-template-columns: repeat(auto-fit, minmax(125px, 1fr)); gap: 8px }
  form { margin-bottom: 8px }
  input, select { min-width: 0; max-width: 100% }
  .settings input { width: 100% }
  .result { max-width: min(290px, 40vw); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; color: var(--color-muted); font-size: 12px }
</style>
