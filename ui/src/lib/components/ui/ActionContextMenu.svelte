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
  let path = $state<{ index: number; scroll: number }[]>([]);
  const parent = $derived.by(() => {
    let level = items;
    let current: ContextItem | undefined;
    for (const { index } of path) {
      current = level[index];
      if (!current?.submenu) return undefined;
      level = current.submenu;
    }
    return current;
  });
  const visible = $derived(parent?.submenu ?? items);
  const pageTitle = $derived(parent?.submenuTitle ?? parent?.label);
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
    const refs = branchRefs(items);
    if (!items.length || (path.length && !parent) || refs.length !== openedRefs.length ||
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

  async function changePage(index?: number) {
    if (!menu) return;
    const previous = index === undefined ? path.pop() : undefined;
    if (index !== undefined) path.push({ index, scroll: menu.scrollTop });
    await tick();
    if (!menu) return;
    fit();
    menu.scrollTop = previous?.scroll ?? 0;
    const target = previous && menu.querySelector<HTMLButtonElement>(`[data-item="${previous.index}"]:not(:disabled)`);
    (target ?? menu.querySelector<HTMLButtonElement>('[data-item]:not(:disabled)') ?? menu).focus();
  }

  function handleMenu(event: KeyboardEvent) {
    if (path.length && (event.key === 'ArrowLeft' || event.key === 'Escape')) {
      event.preventDefault();
      event.stopPropagation();
      void changePage();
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
  <div bind:this={menu} use:placeMenu class="menu context-menu" popover="manual" role="menu" tabindex="-1" aria-label={pageTitle ?? label} style:left={`${position.x}px`} style:top={`${position.y}px`} onkeydown={handleMenu}>
    {#if parent}
      <button class="menu-back" role="menuitem" tabindex="-1" onclick={() => changePage()}>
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
          aria-haspopup={item.submenu ? 'menu' : undefined} disabled={item.disabled} title={item.reason}
          tabindex="-1" onclick={() => {
            if (item.submenu) return changePage(i);
            close(true);
            item.action?.();
          }}>
          {#if item.icon}<item.icon size={15} />{/if}{item.label}{#if item.submenu}<ChevronRight size={14} class="submenu-arrow" />{/if}
        </button>
      {/if}
    {/each}
  </div>
{/if}
<style>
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
