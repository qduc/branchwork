<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Button from '../components/ui/Button.svelte';
  import { BranchworkClient } from '../api/client';
  import { isNative, saveNativeFilePatch } from '../api/transport';
  import { toasts } from '../stores/toast.svelte';

  type Area = 'staged' | 'unstaged' | 'working';
  let { client, paths, initialArea, onclose }: {
    client: BranchworkClient;
    paths: Record<Area, string[]>;
    initialArea: 'staged' | 'unstaged';
    onclose: () => void;
  } = $props();
  const areaNames = { staged: 'Staged', unstaged: 'Unstaged', working: 'Combined since last commit' };
  const areaHelp = {
    staged: 'Changes staged for the next commit.',
    unstaged: 'Changes from the staging area to the working tree.',
    working: 'Changes from the last commit to the working tree, including untracked files.'
  };
  const areas: Area[] = ['staged', 'unstaged', 'working'];
  let area = $state<Area>('working');
  let open = $state(true);
  let review = $state<{ token: string; bytes: number; area: Area; paths: string[] }>();
  let busy = $state(false);
  let loading = $state(true);
  let error = $state('');
  let request = 0;

  onMount(() => { void prepare(initialArea); });

  async function prepare(scope: Area) {
    const current = ++request;
    area = scope;
    review = undefined;
    error = '';
    loading = true;
    const selected = paths[scope];
    try {
      const result = await client.reviewFilePatch(scope, selected);
      if (current === request) review = { ...result, area: scope, paths: selected };
    } catch (cause) {
      if (current === request) error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current === request) loading = false;
    }
  }

  async function save() {
    if (!review || busy) return;
    const { area, paths, token } = review;
    busy = true;
    try {
      if (isNative()) {
        if (!(await saveNativeFilePatch(client.checkout ?? '', area, paths, token))) return;
      } else {
        const response = await client.downloadBinary('file-patch', { area, mode: 'download', token }, paths.join('\0'));
        if (!response.ok) throw new Error((await response.text()) || response.statusText);
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = `${area}-changes.patch`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      }
      onclose();
      toasts.notify(isNative() ? 'Saved patch.' : 'Downloaded patch.', 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      review = undefined;
    } finally { busy = false; }
  }
</script>

<Modal title="Export file patch" bind:open {onclose} {busy} {error}>
  <label>Changes to export
    <select value={area} disabled={busy} onchange={(event) => prepare(event.currentTarget.value as Area)}>
      {#each areas as option}
        {#if paths[option].length}<option value={option}>{areaNames[option]}</option>{/if}
      {/each}
    </select>
  </label>
  <p>{areaHelp[area]}</p>
  <ul class="workflow-list">
    {#each paths[area] as path (path)}<li><code>{path}</code></li>{/each}
  </ul>
  {#if loading}<p role="status">Preparing patch…</p>{/if}
  {#if review}<p role="status">{review.paths.length} {review.paths.length === 1 ? 'file' : 'files'} · {review.bytes.toLocaleString()} bytes</p>{/if}
  {#if error}<Button onclick={() => prepare(area)} disabled={busy}>Review current changes</Button>{/if}
  {#snippet footer()}
    <Button onclick={onclose} disabled={busy}>Cancel</Button>
    <Button onclick={save} variant="primary" disabled={busy || loading || !review}>{isNative() ? 'Save patch…' : 'Download patch'}</Button>
  {/snippet}
</Modal>
