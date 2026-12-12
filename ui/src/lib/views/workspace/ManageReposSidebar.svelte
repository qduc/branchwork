<script lang="ts">
  import { tick } from 'svelte';
  import { FolderOpen, Plus, Search } from '@lucide/svelte';
  import Button from '../../components/ui/Button.svelte';
  import { workspaceStore } from '../../stores/workspace.svelte';
  import { toasts } from '../../stores/toast.svelte';
  import { chooseNativeDirectory, isNative } from '../../api/transport';
  let addPath = $state('');
  let discoverPath = $state('');
  let source = $state('');
  let destination = $state('');
  let destinationInput = $state<HTMLInputElement>();
  let pickedParent = $state('');
  let windowsPath = $state(isNative() && navigator.platform.startsWith('Win'));
  let candidates = $state<Array<{ id: string; name: string; path: string }>>([]);
  let busy = $state('');
  let error = $state('');
  function clonePath(path: string, windows: boolean) {
    return (windows ? path.replaceAll('\\', '/') : path).replace(/\/+$/, '');
  }

  function cloneLeaf(path: string, pickedParent: string, windows: boolean) {
    const normalized = clonePath(path, windows);
    const parent = clonePath(pickedParent, windows);
    const atPickedParent = pickedParent && (windows
      ? normalized.toLowerCase() === parent.toLowerCase()
      : normalized === parent);
    if (atPickedParent) return '';
    const leaf = normalized.split('/').at(-1) ?? '';
    return leaf === '.' || leaf === '..' || (windows && /^[A-Za-z]:$/.test(leaf)) ? '' : leaf;
  }

  $effect(() => {
    destinationInput?.setCustomValidity(cloneLeaf(destination.trimEnd(), pickedParent, windowsPath)
      ? ''
      : 'Enter a name for the new checkout folder.');
  });

  async function browse(purpose: string, current: string, trigger: HTMLButtonElement) {
    let focusTarget: HTMLElement = trigger;
    try {
      const selection = await chooseNativeDirectory(purpose, current);
      if (!selection) return;
      if (purpose === 'checkout') addPath = selection.path;
      else if (purpose === 'discover') discoverPath = selection.path;
      else {
        windowsPath = selection.separator === '\\';
        const leaf = cloneLeaf(current, pickedParent, windowsPath);
        pickedParent = selection.path;
        const parent = selection.path.endsWith(selection.separator) ? selection.path : selection.path + selection.separator;
        destination = parent + leaf;
        await tick();
        if (destinationInput?.isConnected) {
          focusTarget = destinationInput;
          destinationInput.setSelectionRange(parent.length, destination.length);
        }
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (focusTarget.isConnected) focusTarget.focus();
    }
  }
  async function run(op: string, body: string, extra: Record<string, unknown> = {}) {
    busy = op; error = '';
    try { const result = await workspaceStore.action(op, body, extra); if (op === 'discover') candidates = (result as unknown as { repos: typeof candidates }).repos; }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause); toasts.notifyError(cause); }
    finally { busy = ''; }
  }
</script>
<aside id="manage" class="repository-tools" aria-labelledby="repository-tools-heading">
  <h2 id="repository-tools-heading">Repository tools</h2>
  <div class="tool-forms">
    <form id="add" onsubmit={(event) => { event.preventDefault(); void run('add', addPath); }}>
      <h3>Add a repository</h3>
      <div class="path-input">
        <label>Checkout path<input id="repo-path" bind:value={addPath} required placeholder="/path/to/repository" /></label>
        {#if isNative()}<button class="button md" id="browse-checkout" type="button" onclick={(event) => browse('checkout', addPath, event.currentTarget)}>Browse…</button>{/if}
      </div>
      <Button type="submit" disabled={busy !== ''}>
        {#snippet icon()}<Plus size={14} />{/snippet}
        Add repository
      </Button>
    </form>
    <form id="discover" onsubmit={(event) => { event.preventDefault(); void run('discover', discoverPath); }}>
      <h3>Find repositories in a folder</h3>
      <div class="path-input">
        <label>Folder path<input id="folder-path" bind:value={discoverPath} required placeholder="/path/to/projects" /></label>
        {#if isNative()}<button class="button md" id="browse-discover" type="button" onclick={(event) => browse('discover', discoverPath, event.currentTarget)}>Browse…</button>{/if}
      </div>
      <Button type="submit" disabled={busy !== ''}>
        {#snippet icon()}<Search size={14} />{/snippet}
        Find repositories
      </Button>
    </form>
    <section id="candidate-list" class="discovered-repositories" aria-label="Repositories found">
      {#if candidates.length}
        <h3>Repositories found</h3>
        {#each candidates as candidate (candidate.id)}
          <button type="button" onclick={() => void run('add', candidate.path)}>
            <strong>{candidate.name}</strong><span title={candidate.path}>{candidate.path}</span>
          </button>
        {/each}
      {/if}
    </section>
    <details>
      <summary>Clone a repository</summary>
      <form id="clone" onsubmit={(event) => { event.preventDefault(); void run('clone', source, { destination }); }}>
        <label>Git URL or source path<input id="clone-source" bind:value={source} required /></label>
        <div class="path-input">
          <label>New checkout path<input id="clone-destination" bind:this={destinationInput} bind:value={destination} required /></label>
          {#if isNative()}<button class="button md" id="browse-clone-parent" type="button" onclick={(event) => browse('clone-parent', destination, event.currentTarget)}>Choose parent…</button>{/if}
        </div>
        <Button type="submit" disabled={busy !== ''}>
          {#snippet icon()}<FolderOpen size={14} />{/snippet}
          Clone repository
        </Button>
      </form>
    </details>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
</aside>

<style>
  .repository-tools {
    width: 282px;
    flex: 0 0 auto;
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
  .tool-forms { display: grid; }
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
  .discovered-repositories:not(:empty) { display: grid; padding: 8px 12px; border-bottom: 1px solid var(--color-line); }
  .discovered-repositories h3 { margin: 0 0 4px; }
  .discovered-repositories button { display: grid; min-width: 0; gap: 2px; text-align: left; padding: 4px; }
  .discovered-repositories button:hover { background: var(--color-raised); }
  .discovered-repositories span { color: var(--color-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .error { padding: 8px 12px; overflow-wrap: anywhere; }

  @media (max-width: 790px) {
    .repository-tools { width: 100%; border-left: 0; border-top: 1px solid var(--color-line); }
  }
</style>
