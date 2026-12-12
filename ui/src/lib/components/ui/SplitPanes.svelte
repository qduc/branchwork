<script lang="ts">
  import type { Snippet } from 'svelte';
  import { preferences } from '../../stores/preferences.svelte';
  let { first, second, storageKey, initial = 300, ratio, horizontal = false }: { first: Snippet; second: Snippet; storageKey: string; initial?: number; ratio?: number; horizontal?: boolean } = $props();
  let dragSize = $state<number>();
  const preferredSize = $derived(dragSize ?? preferences.paneWidths[storageKey]);
  const basis = $derived(preferredSize !== undefined || !ratio ? `${preferredSize ?? initial}px` : `${ratio * 100}%`);
  let root: HTMLDivElement;
  let resizer: HTMLButtonElement;
  let dragging = $state(false);
  const firstMinimum = $derived(horizontal ? 220 : 180);
  const dimension = $derived(horizontal ? 'width' : 'height');
  const paneSize = $derived(`clamp(min(${firstMinimum}px, (100% - 3px) / 2), ${basis}, max(calc(100% - 183px), (100% - 3px) / 2))`);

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
    dragSize = Math.min(max, Math.max(min, offset));
  }

  function stop() {
    if (!dragging) return;
    dragging = false;
    if (dragSize !== undefined) preferences.setPaneWidth(storageKey, dragSize);
    dragSize = undefined;
  }

  function resize(event: KeyboardEvent) {
    const decrement = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const increment = horizontal ? 'ArrowRight' : 'ArrowDown';
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      preferences.resetPaneWidth(storageKey);
      return;
    }
    if (![decrement, increment, 'Home', 'End'].includes(event.key)) return;

    event.preventDefault();
    const { min, max } = limits();
    const current = Math.min(max, Math.max(min, preferredSize ?? root.children[0].getBoundingClientRect()[dimension]));
    let size;
    if (event.key === 'Home') size = min;
    else if (event.key === 'End') size = max;
    else size = Math.min(max, Math.max(min, current + (event.key === increment ? 16 : -16)));
    preferences.setPaneWidth(storageKey, size);
  }
</script>
<div bind:this={root} class="split-panes" class:horizontal>
  <div class="split-first" style:width={horizontal ? paneSize : undefined} style:height={!horizontal ? paneSize : undefined}>{@render first()}</div>
  <button bind:this={resizer} class="split-resizer" class:dragging aria-label="Resize panes" title="Drag to resize · Double-click or press Enter to reset" ondblclick={() => preferences.resetPaneWidth(storageKey)} onpointerdown={(event) => {
    dragging = true;
    resizer.setPointerCapture(event.pointerId);
  }} onpointermove={move} onlostpointercapture={stop} onkeydown={resize}></button>
  <div class="split-second">{@render second()}</div>
</div>
