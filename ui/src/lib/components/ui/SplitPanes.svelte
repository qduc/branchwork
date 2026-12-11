<script lang="ts">
  import type { Snippet } from 'svelte';
  import { preferences } from '../../stores/preferences.svelte';
  let { first, second, storageKey, initial = 300, horizontal = false }: { first: Snippet; second: Snippet; storageKey: string; initial?: number; horizontal?: boolean } = $props();
  let size = $state(0);
  let resizer: HTMLButtonElement;
  $effect(() => { if (!size) size = preferences.paneWidths[storageKey] ?? initial; });
  let dragging = $state(false);
  function move(event: PointerEvent) {
    if (!dragging) return;
    const root = resizer.parentElement;
    if (!root) return;
    const bounds = root.getBoundingClientRect();
    size = Math.max(180, Math.min((horizontal ? bounds.width : bounds.height) - 180, horizontal ? event.clientX - bounds.left : event.clientY - bounds.top));
  }
  function stop() { if (dragging) { dragging = false; preferences.setPaneWidth(storageKey, size); } }
</script>
<div class="split-panes" class:horizontal>
  <div class="split-first" style:width={horizontal ? `clamp(220px, ${size}px, calc(100% - 180px))` : undefined} style:height={!horizontal ? `${size}px` : undefined}>{@render first()}</div>
  <button bind:this={resizer} class="split-resizer" class:dragging aria-label="Resize panes" onpointerdown={(event) => { dragging = true; resizer.setPointerCapture(event.pointerId); }} onpointermove={move} onpointerup={stop} onkeydown={(event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { size -= 16; preferences.setPaneWidth(storageKey, size); }
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { size += 16; preferences.setPaneWidth(storageKey, size); }
    if (event.key === 'Home') { size = 180; preferences.setPaneWidth(storageKey, size); }
    if (event.key === 'End') { size = 520; preferences.setPaneWidth(storageKey, size); }
  }}></button>
  <div class="split-second">{@render second()}</div>
</div>
<svelte:window onpointerup={stop} />
