<script lang="ts">
  import { cloneFolderName, destinationLeaf, selectFolderName, underParent } from './destination';
  import RepositoryPath from './RepositoryPath.svelte';
  import { tick } from 'svelte';
  import { FolderOpen, Plus, Search } from '@lucide/svelte';
  import Button from '../../components/ui/Button.svelte';
  import { sharedFolders } from '../../sharedFolders';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { chooseNativeDirectory, isNative } from '../../api/transport';
  let { onopen }: { onopen: (id: string) => void } = $props();
  let addPath = $state('');
  let discoverPath = $state('');
  let source = $state('');
  let destination = $state('');
  let destinationInput = $state<HTMLInputElement>();
  let pickedParent = $state('');
  let windowsPath = $state(isNative() && navigator.platform.startsWith('Win'));
  let candidates = $state<Array<{ name: string; path: string }>>([]);
  const shared = $derived(sharedFolders(candidates));
  let searched = $state('');
  const saved = $derived(new Set(workspaceStore.repos.map(repo => repo.path)));
  let result = $state<{ form: string; id: string; already: boolean }>();
  const added = $derived(workspaceStore.repos.find(repo => repo.id === result?.id));
  let form = $state('');
  let busy = $state('');
  let error = $state('');
  let pickerError = $state<{ section: string; message: string }>();
  const invalidField = $derived(form !== 'clone' ? '' :
    error.startsWith('Git URL or source path: ') ? 'clone-source' :
    error.startsWith('New checkout path: ') ? 'clone-destination' : '');
  let tools: HTMLElement;
  let attempt = 0;
  function edited(section: string) {
    if (pickerError?.section === section) pickerError = undefined;
    if (form !== section) return;
    // A delayed result must never offer Open beside a different source or path.
    attempt++;
    result = undefined;
    error = '';
  }

  $effect(() => {
    destinationInput?.setCustomValidity(destinationLeaf(destination.trimEnd(), pickedParent, windowsPath)
      ? ''
      : 'Enter a name for the new checkout folder.');
  });

  async function browse(purpose: string, current: string, trigger: HTMLButtonElement) {
    const section = purpose === 'checkout' ? 'add' : purpose === 'discover' ? 'discover' : 'clone';
    pickerError = undefined;
    let focusTarget: HTMLElement = trigger;
    try {
      const selection = await chooseNativeDirectory(purpose, current);
      if (!selection) return;
      edited(section);
      if (purpose === 'checkout') addPath = selection.path;
      else if (purpose === 'discover') discoverPath = selection.path;
      else {
        windowsPath = selection.separator === '\\';
        const next = underParent(selection, current, pickedParent, cloneFolderName(source, windowsPath));
        pickedParent = selection.path;
        destination = next.destination;
        await tick();
        if (destinationInput?.isConnected) {
          focusTarget = destinationInput;
          selectFolderName(destinationInput, next.start);
        }
      }
    } catch (cause) {
      pickerError = { section, message: cause instanceof Error ? cause.message : String(cause) };
    } finally {
      if (focusTarget.isConnected) focusTarget.focus();
    }
  }
  async function run(op: string, body: string, extra: Record<string, unknown> = {}) {
    if (busy) return;
    const request = ++attempt;
    const opener = document.activeElement;
    form = op === 'candidate' ? 'discover' : op;
    pickerError = undefined;
    busy = op;
    error = '';
    result = undefined;
    if (op === 'discover') searched = '';
    try {
      const previous = workspaceStore.repos;
      const response = await workspaceStore.action(op === 'candidate' ? 'add' : op, body, extra);
      if (request !== attempt) return;
      if (op === 'discover') {
        candidates = response.repos as typeof candidates;
        searched = body;
      } else if (op !== 'candidate' && typeof response.id === 'string') {
        result = { form, id: response.id, already: previous.some(repo => repo.id === response.id) };
      }
    } catch (cause) {
      if (request === attempt) error = cause instanceof Error ? cause.message : String(cause);
    }
    finally { busy = ''; }
    await tick();
    if (request !== attempt || !tools?.isConnected ||
        (document.activeElement !== document.body && document.activeElement !== opener)) return;
    if (op === 'discover' || op === 'candidate') {
      const entries = [...tools.querySelectorAll<HTMLButtonElement>('#candidate-list button')];
      const index = entries.findIndex(button => button.title === body);
      const next = error ? entries[index] : entries.slice(index + 1).find(button => !button.disabled);
      (next ?? entries.find(button => !button.disabled) ?? tools.querySelector<HTMLInputElement>('#folder-path'))?.focus();
    } else if (invalidField) {
      const input = tools.querySelector<HTMLInputElement>('#' + invalidField)!;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollLeft = input.scrollWidth;
      tools.querySelector('#clone-error')?.scrollIntoView?.({ block: 'nearest' });
    } else {
      const field = form === 'add' ? '#repo-path' : '#clone button[type=submit]';
      tools.querySelector<HTMLElement>(error ? field : '.success button:enabled')?.focus();
    }
  }
</script>
{#snippet feedback(section: string)}
  {#if pickerError?.section === section}<p class="error" role="alert">{pickerError.message}</p>{/if}
  {#if error && form === section}<p id="{section}-error" class="error" role="alert">{error}</p>
  {:else if added && result?.form === section}
    {@const repo = added}
    <p class="success" role="status">
      <span>{result.already ? 'Already saved' : section === 'clone' ? 'Cloned' : 'Added'} · {repo.name}</span>
      <Button size="sm" onclick={() => onopen(repo.id)} disabled={!!repo.error}>Open</Button>
    </p>
  {/if}
{/snippet}
<aside id="manage" class="repository-tools" aria-labelledby="repository-tools-heading" bind:this={tools}>
  <h2 id="repository-tools-heading">Repository tools</h2>
  <div class="tool-forms">
    <form id="add" oninput={() => edited('add')} onsubmit={(event) => { event.preventDefault(); void run('add', addPath); }}>
      <h3>Add a repository</h3>
      <div class="path-input">
        <label>Checkout path<input id="repo-path" bind:value={addPath} required placeholder="/path/to/repository" /></label>
        {#if isNative()}<button class="button md" id="browse-checkout" type="button" onclick={(event) => browse('checkout', addPath, event.currentTarget)}>Browse…</button>{/if}
      </div>
      <Button type="submit" disabled={busy !== ''}>
        {#snippet icon()}<Plus size={14} />{/snippet}
        {busy === 'add' ? 'Adding…' : 'Add repository'}
      </Button>
      {@render feedback('add')}
    </form>
    <form id="discover" oninput={() => edited('discover')} onsubmit={(event) => { event.preventDefault(); void run('discover', discoverPath); }}>
      <h3>Find repositories in a folder</h3>
      <div class="path-input">
        <label>Folder path<input id="folder-path" bind:value={discoverPath} required placeholder="/path/to/projects" /></label>
        {#if isNative()}<button class="button md" id="browse-discover" type="button" onclick={(event) => browse('discover', discoverPath, event.currentTarget)}>Browse…</button>{/if}
      </div>
      <Button type="submit" disabled={busy !== ''}>
        {#snippet icon()}<Search size={14} />{/snippet}
        {busy === 'discover' ? 'Searching…' : 'Find repositories'}
      </Button>
      {@render feedback('discover')}
    </form>
    <section id="candidate-list" class="discovered-repositories" aria-label="Repositories found">
      {#if searched && searched === discoverPath}
        <h3 role="status">{candidates.length ? `${candidates.length} found` : 'No repositories found'}</h3>
        {#each candidates as candidate (candidate.path)}
          {@const registered = saved.has(candidate.path)}
          <button type="button" disabled={registered || !!busy} title={candidate.path}
            onclick={() => void run('candidate', candidate.path)}>
            <strong>{candidate.name}</strong><small>{registered ? 'Saved' : 'Add'}</small>
            <RepositoryPath path={candidate.path} shared={shared.get(candidate.name)} />
          </button>
        {/each}
      {/if}
    </section>
    <details>
      <summary>Clone a repository</summary>
      <form id="clone" oninput={() => edited('clone')} onsubmit={(event) => { event.preventDefault(); void run('clone', source, { destination }); }}>
        <label>Git URL or source path<input id="clone-source" aria-invalid={invalidField === 'clone-source'} aria-describedby={invalidField === 'clone-source' ? 'clone-error' : undefined} bind:value={source} required /></label>
        <div class="path-input">
          <label>New checkout path<input id="clone-destination" aria-invalid={invalidField === 'clone-destination'} aria-describedby={invalidField === 'clone-destination' ? 'clone-error' : undefined} bind:this={destinationInput} bind:value={destination} required /></label>
          {#if isNative()}<button class="button md" id="browse-clone-parent" type="button" onclick={(event) => browse('clone-parent', destination, event.currentTarget)}>Choose parent…</button>{/if}
        </div>
        <Button type="submit" disabled={busy !== ''}>
          {#snippet icon()}<FolderOpen size={14} />{/snippet}
          {busy === 'clone' ? 'Cloning…' : 'Clone repository'}
        </Button>
        {@render feedback('clone')}
      </form>
    </details>
  </div>
</aside>

<style>
  .repository-tools {
    width: 282px;
    flex: 0 0 auto;
    overflow: auto;
    border-left: 1px solid var(--color-line);
    background: var(--color-side);
  }
  h2 {
    display: flex;
    align-items: center;
    min-height: 36px;
    padding: 3px 12px;
    border-bottom: 1px solid var(--color-line);
    font-size: 13px;
  }
  .tool-forms { display: grid; grid-template-columns: minmax(0, 1fr); }
  form { display: grid; align-items: end; justify-items: start; gap: 8px; padding: 12px; }
  .tool-forms > form { border-bottom: 1px solid var(--color-line); }
  form > label, .path-input { width: 100%; min-width: 0; }
  .path-input { display: flex; align-items: end; gap: 6px; }
  .path-input label { min-width: 0; flex: 1; }
  input { width: 100%; min-width: 0; height: 28px; min-height: 28px; }
  details { border-bottom: 1px solid var(--color-line); }
  summary { cursor: pointer; padding: 9px 12px; }
  summary:hover { background: var(--color-raised); }
  summary:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
  details form { padding-top: 3px; }
  .discovered-repositories:not(:empty) { display: grid; grid-template-columns: minmax(0, 1fr); max-height: 240px; overflow: auto; padding: 8px; border-bottom: 1px solid var(--color-line); }
  .discovered-repositories h3 { margin: 0 0 4px; }
  .discovered-repositories button { display: grid; grid-template-columns: minmax(0, 1fr) auto; min-width: 0; gap: 2px; text-align: left; padding: 5px 4px; }
  .discovered-repositories button:disabled { opacity: 1; color: var(--color-muted); cursor: default; }
  .discovered-repositories button:enabled:hover { background: var(--color-selection); }
  .discovered-repositories button:enabled small { color: var(--color-accent); }
  .discovered-repositories strong { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .error, .success { overflow-wrap: anywhere; font-size: 12px; }
  .success { display: flex; align-items: center; gap: 8px; color: var(--color-green); }

  @media (max-width: 790px) {
    .repository-tools { width: 100%; border-left: 0; border-top: 1px solid var(--color-line); }
  }
</style>
