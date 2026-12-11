<script lang="ts">
  import type { Snippet } from 'svelte';
  import { preferences } from '../../stores/preferences.svelte';
  let { first, second, storageKey, initial = 300, horizontal = false }: { first: Snippet; second: Snippet; storageKey: string; initial?: number; horizontal?: boolean } = $props();
  let size = $state<number>();
  const preferredSize = $derived(size ?? preferences.paneWidths[storageKey] ?? initial);
  let root: HTMLDivElement;
  let resizer: HTMLButtonElement;
  let dragging = $state(false);
  const firstMinimum = $derived(horizontal ? 220 : 180);
  const dimension = $derived(horizontal ? 'width' : 'height');
  const paneSize = $derived(`clamp(min(${firstMinimum}px, (100% - 3px) / 2), ${preferredSize}px, max(calc(100% - 183px), (100% - 3px) / 2))`);

  function limits() {
    const available = root.getBoundingClientRect()[dimension] - resizer.getBoundingClientRect()[dimension];
    return {
      min: Math.min(firstMinimum, available / 2),
      max: Math.max(available - 180, available / 2),
    };
  }

  function move(event: PointerEvent) {
    if (!dragging) return;
    const bounds = root.getBoundingClientRect();
    const offset = horizontal ? event.clientX - bounds.left : event.clientY - bounds.top;
    const { min, max } = limits();
    size = Math.min(max, Math.max(min, offset));
  }

  function stop() {
    if (!dragging) return;
    dragging = false;
    if (size !== undefined) preferences.setPaneWidth(storageKey, size);
  }

  function resize(event: KeyboardEvent) {
    const decrement = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const increment = horizontal ? 'ArrowRight' : 'ArrowDown';
    if (![decrement, increment, 'Home', 'End'].includes(event.key)) return;

    event.preventDefault();
    const { min, max } = limits();
    const current = Math.min(max, Math.max(min, preferredSize));
    if (event.key === 'Home') size = min;
    else if (event.key === 'End') size = max;
    else size = Math.min(max, Math.max(min, current + (event.key === increment ? 16 : -16)));
    preferences.setPaneWidth(storageKey, size);
  }
</script>
<div bind:this={root} class="split-panes" class:horizontal>
  <div class="split-first" style:width={horizontal ? paneSize : undefined} style:height={!horizontal ? paneSize : undefined}>{@render first()}</div>
  <button bind:this={resizer} class="split-resizer" class:dragging aria-label="Resize panes" onpointerdown={(event) => {
    dragging = true;
    resizer.setPointerCapture(event.pointerId);
  }} onpointermove={move} onlostpointercapture={stop} onkeydown={resize}></button>
  <div class="split-second">{@render second()}</div>
</div>
