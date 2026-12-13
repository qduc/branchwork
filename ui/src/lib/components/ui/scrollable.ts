import { tick } from 'svelte';

// Keep a long diagnostic keyboard-readable without adding a tab stop for
// every single-line message. A retry can replace it while the box stays open.
export function scrollable(node: HTMLElement, _message: string) {
  function measure() {
    if (node.scrollHeight > node.clientHeight) node.tabIndex = 0;
    else node.removeAttribute('tabindex');
  }
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
  observer?.observe(node);
  measure();
  return {
    update() { node.scrollTop = 0; void tick().then(measure); },
    destroy() { observer?.disconnect(); },
  };
}
