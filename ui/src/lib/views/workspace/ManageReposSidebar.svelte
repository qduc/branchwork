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
<aside id="manage" class="manage-repos">
  <form id="add" onsubmit={(event) => { event.preventDefault(); void run('add', addPath); }}>
    <h3>Add a repository</h3><div class="folder-picker-row"><label>Checkout path<input id="repo-path" bind:value={addPath} required placeholder="/path/to/repository" /></label>{#if isNative()}<button class="button md" id="browse-checkout" type="button" onclick={(event) => browse('checkout', addPath, event.currentTarget)}>Browse…</button>{/if}</div>
    <Button type="submit" variant="primary" disabled={busy !== ''}>{#snippet icon()}<Plus size={15} />{/snippet}Add repository</Button>
  </form>
  <form id="discover" onsubmit={(event) => { event.preventDefault(); void run('discover', discoverPath); }}>
    <h3>Find repositories in a folder</h3><div class="folder-picker-row"><label>Folder path<input id="folder-path" bind:value={discoverPath} required placeholder="/path/to/projects" /></label>{#if isNative()}<button class="button md" id="browse-discover" type="button" onclick={(event) => browse('discover', discoverPath, event.currentTarget)}>Browse…</button>{/if}</div>
    <Button type="submit" disabled={busy !== ''}>{#snippet icon()}<Search size={15} />{/snippet}Find repositories</Button>
  </form>
  <details><summary>Clone a repository</summary><form id="clone" onsubmit={(event) => { event.preventDefault(); void run('clone', source, { destination }); }}>
    <label>Git URL or source path<input id="clone-source" bind:value={source} required /></label>
    <div class="folder-picker-row"><label>New checkout path<input id="clone-destination" bind:this={destinationInput} bind:value={destination} required /></label>{#if isNative()}<button class="button md" id="browse-clone-parent" type="button" onclick={(event) => browse('clone-parent', destination, event.currentTarget)}>Choose parent…</button>{/if}</div>
    <Button type="submit" disabled={busy !== ''}>{#snippet icon()}<FolderOpen size={15} />{/snippet}Clone repository</Button>
  </form></details>
  <section id="candidate-list" class="discover-results" aria-label="Repositories found">{#if candidates.length}<h3>Repositories found</h3>{#each candidates as candidate}<button onclick={() => void run('add', candidate.path)}><strong>{candidate.name}</strong><span>{candidate.path}</span></button>{/each}{/if}</section>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</aside>
