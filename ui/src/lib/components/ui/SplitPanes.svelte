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
  const arrows = $derived(horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']);
  const help = $derived((horizontal ? 'Drag or use Left / Right to adjust width.' : 'Drag or use Up / Down to adjust height.')
    + ' Home and End move to the limits. Double-click or press Enter or Space to reset.');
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
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const [decrement, increment] = arrows;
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
  <button type="button" bind:this={resizer} class="split-resizer" class:dragging aria-label="Resize panes"
    aria-keyshortcuts={arrows.join(' ') + ' Home End Enter Space'}
    aria-describedby={'resize-' + storageKey}
    title={help} ondblclick={() => preferences.resetPaneWidth(storageKey)} onpointerdown={(event) => {
    if (event.button !== 0 || dragging) return;
    dragging = true;
    resizer.setPointerCapture(event.pointerId);
  }} onpointermove={move} onpointercancel={() => dragSize = undefined} onlostpointercapture={stop} onkeydown={resize}></button>
  <div class="split-second">{@render second()}</div>
  <span hidden id={'resize-' + storageKey}>{help}</span>
</div>
