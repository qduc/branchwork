<script lang="ts">
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import type { MenuItem } from './ActionDropdown.svelte';
  let { items, children, label = 'Commit actions' }: {
    items: MenuItem[];
    children: Snippet<[(trigger: HTMLElement) => void]>;
    label?: string;
  } = $props();
  let position = $state<{ x: number; y: number } | null>(null);
  let menu = $state<HTMLDivElement>();
  let opener: HTMLElement | null = null;

  // A popover paints above the page but remains a child in the accessibility
  // tree. A menu belongs beside a grid or tab list, never among its rows or tabs.
  function placeMenu(node: HTMLElement) {
    const owner = node.closest('[role=grid], [role=tablist], [role=listbox]');
    if (!owner) return;
    owner.after(node);
    return { destroy: () => node.remove() };
  }

  async function show(x: number, y: number, trigger: HTMLElement | null) {
    if (!items.length) return;
    opener = trigger;
    position = { x, y };
    await tick();
    if (!position || !menu) return;
    menu.showPopover?.();
    fit();
    (menu.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? menu).focus({ preventScroll: true });
  }

  function fit() {
    if (!position || !menu) return;
    position = {
      x: Math.max(0, Math.min(position.x, window.innerWidth - menu.offsetWidth)),
      y: Math.max(0, Math.min(position.y, window.innerHeight - menu.offsetHeight)),
    };
  }

  $effect(() => {
    if (!position) return;
    if (!items.length) return close(true);
    function outside(event: Event) {
      if (event.target instanceof Node && !menu?.contains(event.target)) close();
    }
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('focusin', outside, true);
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('focusin', outside, true);
      window.removeEventListener('resize', fit);
    };
  });

  function close(restoreFocus = false) {
    position = null;
    if (restoreFocus) opener?.focus({ preventScroll: true });
  }

  function handleTrigger(event: KeyboardEvent) {
    if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
    if (!(event.target instanceof HTMLElement)) return;
    event.preventDefault();
    openAt(event.target);
  }

  function openAt(trigger: HTMLElement) {
    const bounds = trigger.getBoundingClientRect();
    void show(bounds.left + 8, bounds.bottom, trigger);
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
<div class="context-trigger" role="presentation" onkeydown={handleTrigger} oncontextmenu={(event) => {
  event.preventDefault();
  const trigger = event.target instanceof Element ? event.target.closest<HTMLElement>('button, [role=row], [role=button]') : null;
  void show(event.clientX, event.clientY, trigger);
}}>{@render children(openAt)}</div>
{#if position}
  <div bind:this={menu} use:placeMenu class="menu context-menu" popover="manual" role="menu" tabindex="-1" aria-label={label} style:left={`${position.x}px`} style:top={`${position.y}px`} onkeydown={handleMenu}>
    {#if label !== 'Commit actions'}<div class="menu-title">{label}</div>{/if}
    {#each items as item, i}
      {#if item.divider || (item.danger && !items[i-1]?.danger)}<hr />{/if}
      {#if !item.divider}
      <button role="menuitem" class:danger={item.danger} disabled={item.disabled} title={item.reason} tabindex="-1" onclick={() => {
        close(true);
        item.action?.();
      }}>{item.label}</button>
      {/if}
    {/each}
  </div>
{/if}
