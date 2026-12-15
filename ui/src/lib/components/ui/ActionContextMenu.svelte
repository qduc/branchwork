<script lang="ts">
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { ChevronLeft, ChevronRight, GitBranch } from '@lucide/svelte';
  import type { MenuItem } from './ActionDropdown.svelte';
  export interface ContextItem extends MenuItem {
    icon?: typeof GitBranch;
    group?: string;
    branch?: string;
    submenu?: ContextItem[];
    submenuTitle?: string;
    ref?: string;
  }
  let { items, children, label = 'Commit actions' }: {
    items: ContextItem[];
    children: Snippet<[(trigger: HTMLElement) => void]>;
    label?: string;
  } = $props();
  let position = $state<{ x: number; y: number } | null>(null);
  let menu = $state<HTMLDivElement>();
  // Resolve the path against live items so eligibility updates reach an open submenu.
  let path = $state<number[]>([]);
  const panels: HTMLDivElement[] = [];
  const levels = $derived.by(() => {
    const result = [{ visible: items, pageTitle: label }];
    for (const index of path) {
      const parent = result[result.length - 1].visible[index];
      if (!parent?.submenu || parent.disabled) break;
      result.push({ visible: parent.submenu, pageTitle: parent.submenuTitle ?? parent.label });
    }
    return result;
  });
  function branchRefs(level: ContextItem[]): string[] {
    return level.flatMap(item => item.ref ?? (item.submenu ? branchRefs(item.submenu) : []));
  }
  let openedRefs: string[] = [];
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
    openedRefs = branchRefs(items);
    opener = trigger;
    position = { x, y };
    await tick();
    if (!position || !menu) return;
    menu.showPopover?.();
    fit();
    (panels[0].querySelector<HTMLButtonElement>('button:not(:disabled)') ?? panels[0]).focus({ preventScroll: true });
  }

  function fit() {
    if (!position || !menu) return;
    let { x, y } = position;
    let left = false;
    for (let depth = 0; depth <= path.length; depth++) {
      const panel = panels[depth];
      if (!panel) break;
      if (depth) {
        const previous = panels[depth - 1];
        const bounds = previous.getBoundingClientRect();
        const trigger = previous.querySelector<HTMLElement>(`[data-item="${path[depth - 1]}"]`);
        if (!trigger) break;
        const rightSpace = window.innerWidth - bounds.right;
        if ((left ? bounds.left : rightSpace) < panel.offsetWidth) left = bounds.left > rightSpace;
        x = left ? bounds.left - panel.offsetWidth : bounds.right;
        y = trigger.getBoundingClientRect().top - 5;
      }
      panel.style.left = Math.max(0, Math.min(x, window.innerWidth - panel.offsetWidth)) + 'px';
      panel.style.top = Math.max(0, Math.min(y, window.innerHeight - panel.offsetHeight)) + 'px';
    }
  }

  $effect(() => {
    if (!position) return;
    const refs = branchRefs(items);
    if (!items.length || levels.length !== path.length + 1 || refs.length !== openedRefs.length ||
      refs.some((ref, index) => ref !== openedRefs[index])) return close(true);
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
    cancelHover();
    path = [];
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

  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  function cancelHover() {
    clearTimeout(hoverTimer);
  }

  function hover(event: PointerEvent, depth: number, index: number) {
    cancelHover();
    if (event.pointerType === 'touch' || path[depth] === index) return;
    const item = levels[depth].visible[index];
    const trigger = event.currentTarget as HTMLButtonElement;
    function reveal() {
      if (!trigger.isConnected || trigger.disabled) return;
      trigger.focus({ preventScroll: true });
      if (item.submenu) void expand(depth, index, false);
      else path.length = depth;
    }
    // Allow diagonal travel across neighboring items into an open flyout.
    if (path.length > depth) hoverTimer = setTimeout(reveal, 180);
    else reveal();
  }

  async function expand(depth: number, index: number, enter = true) {
    cancelHover();
    path = [...path.slice(0, depth), index];
    await tick();
    if (!menu || path[depth] !== index) return;
    fit();
    const child = panels[depth + 1];
    child.scrollTop = 0;
    if (enter) (child.querySelector<HTMLButtonElement>('[data-item]:not(:disabled)') ?? child).focus();
  }

  function back(depth: number) {
    cancelHover();
    const index = path[depth - 1];
    path.length = depth - 1;
    panels[depth - 1].querySelector<HTMLButtonElement>(`[data-item="${index}"]`)?.focus();
  }

  function handleMenu(event: KeyboardEvent, depth: number) {
    cancelHover();
    if (path.length && (event.key === 'ArrowLeft' || event.key === 'Escape')) {
      event.preventDefault();
      event.stopPropagation();
      back(path.length);
      return;
    }
    if (event.key === 'ArrowRight' && event.target instanceof HTMLButtonElement && event.target.hasAttribute('aria-haspopup')) {
      event.preventDefault();
      event.target.click();
      return;
    }
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      close(true);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;

    path.length = depth;
    const options = [...(panels[depth].querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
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
  <div bind:this={menu} use:placeMenu class="menu-layer" popover="manual" role="presentation">
    {#each levels as { visible, pageTitle }, depth}
      <div bind:this={panels[depth]} class="menu context-menu" role="menu" tabindex="-1" aria-label={pageTitle}
        onpointerenter={cancelHover} onscroll={fit} onkeydown={event => handleMenu(event, depth)}>
        {#if depth}
          <button class="menu-back" role="menuitem" tabindex="-1" onclick={() => back(depth)}>
            <ChevronLeft size={15} />Back · {pageTitle}
          </button>
          <hr />
        {:else if label !== 'Commit actions'}<div class="menu-title">{label}</div>{/if}
        {#each visible as item, i}
          {#if item.branch}
            <div class="menu-branch"><GitBranch size={14} />{item.branch}</div>
          {:else if item.group}
            <div class="menu-group">{item.group}</div>
          {/if}
          {#if item.divider || (item.danger && !visible[i-1]?.danger)}<hr />{/if}
          {#if !item.divider}
            <button role="menuitem" data-item={i} class:danger={item.danger} class:has-icon={!!item.icon}
              onpointerenter={event => hover(event, depth, i)} onpointerleave={cancelHover}
              aria-expanded={item.submenu ? path[depth] === i : undefined}
              aria-haspopup={item.submenu ? 'menu' : undefined} disabled={item.disabled} title={item.reason}
              tabindex="-1" onclick={() => {
                if (item.submenu) return expand(depth, i);
                close(true);
                item.action?.();
              }}>
              {#if item.icon}<item.icon size={15} />{/if}{item.label}{#if item.submenu}<ChevronRight size={14} class="submenu-arrow" />{/if}
            </button>
          {/if}
        {/each}
      </div>
    {/each}
  </div>
{/if}
<style>
  .menu-layer { position: fixed; inset: 0 auto auto 0; margin: 0; padding: 0; border: 0; width: 0; height: 0; overflow: visible; }
  button[aria-expanded="true"] { background: var(--color-selection); }
  .menu-branch, .menu-group { padding: 6px 8px 3px; font-size: 11px; font-weight: 600; color: var(--color-muted); }
  .menu-branch, button.has-icon, button.menu-back { display: flex; align-items: center; justify-content: flex-start; gap: 9px; max-width: min(360px, 90vw); overflow-wrap: anywhere; }
  .menu-branch { font-size: 13px; color: var(--color-text); padding-top: 0; }
  .menu-group, .menu-branch:not(:nth-child(2)) { border-top: 1px solid var(--color-line); margin-top: 4px; padding-top: 7px; }
  button.has-icon { min-width: min(245px, 88vw); }
  .menu-back { position: sticky; top: -5px; z-index: 1; background: var(--color-raised); color: var(--color-muted); }
  .context-menu:has(.menu-back) { overscroll-behavior: contain; scroll-padding-top: 36px; }
  .context-menu:has(.menu-back) button { overflow-wrap: anywhere; }
  .context-menu :global(svg) { flex-shrink: 0; }
  .context-menu :global(.submenu-arrow) { margin-left: auto; }
</style>
