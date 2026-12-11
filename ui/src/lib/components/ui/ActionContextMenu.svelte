<script lang="ts">
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import type { MenuItem } from './ActionDropdown.svelte';
  let { items, children, label = 'Commit actions' }: { items: MenuItem[]; children: Snippet; label?: string } = $props();
  let position = $state<{ x: number; y: number } | null>(null);
  let menu = $state<HTMLDivElement>();
  let opener: HTMLElement | null = null;

  async function show(x: number, y: number, trigger: HTMLElement | null) {
    opener = trigger;
    position = { x, y };
    await tick();
    if (!position || !menu) return;
    position = {
      x: Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth)),
      y: Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight)),
    };
    (menu.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? menu).focus({ preventScroll: true });
  }

  function close(restoreFocus = false) {
    position = null;
    if (restoreFocus) opener?.focus({ preventScroll: true });
  }

  function handleTrigger(event: KeyboardEvent) {
    if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
    if (!(event.target instanceof HTMLElement)) return;
    event.preventDefault();
    const bounds = event.target.getBoundingClientRect();
    void show(bounds.left + 8, bounds.bottom, event.target);
  }

  function handleMenu(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      close(true);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;

    const options = [...(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const current = options.findIndex(option => option === document.activeElement);
    const step = event.key === 'ArrowUp' ? -1 : 1;
    const index = event.key === 'Home' ? 0
      : event.key === 'End' ? options.length - 1
      : (current + step + options.length) % options.length;
    event.preventDefault();
    options[index]?.focus();
  }
</script>
<svelte:window onpointerdown={(event) => { if (position && event.target instanceof Node && !menu?.contains(event.target)) close(); }} />
<div role="presentation" onkeydown={handleTrigger} oncontextmenu={(event) => {
  event.preventDefault();
  const trigger = event.target instanceof Element ? event.target.closest('button') : null;
  void show(event.clientX, event.clientY, trigger);
}}>{@render children()}</div>
{#if position}
  <div bind:this={menu} class="menu context-menu" role="menu" tabindex="-1" aria-label={label} style:left={`${position.x}px`} style:top={`${position.y}px`} onkeydown={handleMenu}>
    {#each items as item}
      <button role="menuitem" class:danger={item.danger} disabled={item.disabled} title={item.reason} tabindex="-1" onclick={() => {
        close(true);
        item.action?.();
      }}>{item.label}</button>
    {/each}
  </div>
{/if}
