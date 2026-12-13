<script lang="ts" module>
  // WebKit doesn't focus a button on click, so a popover also anchors to the control just pressed.
  let pressed: { element: Element; at: number } | null = null;
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', event => {
      const element = event.target instanceof Element ? event.target.closest('button, [role=button], a, input, select') : null;
      pressed = element ? { element, at: Date.now() } : null;
    }, true);
    window.addEventListener('keydown', () => { pressed = null; }, true);
  }
  function opener(): HTMLElement | null {
    const recent = pressed && Date.now() - pressed.at < 1000 && pressed.element.isConnected ? pressed.element : null;
    if (recent instanceof HTMLElement) return recent;
    const active = document.activeElement;
    return active instanceof HTMLElement && active !== document.body ? active : null;
  }
</script>
<script lang="ts">
  import { X } from '@lucide/svelte';
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import IconButton from './IconButton.svelte';
  import { scrollable } from './scrollable';
  /**
   * `popover` presents a quick choice or a preference beside the control that opened it:
   * no backdrop, the page stays visible, and a click outside dismisses it
   * (docs/dialog-design.md, "Which actions need a dialog at all").
   * `inline` renders the same layout in place as the content of a view: always shown,
   * with no backdrop, focus trap, Escape handling or close button.
   */
  interface Props { id?: string; title: string; subtitle?: string; size?: 'sm' | 'md' | 'lg' | 'xl' | 'fullscreen'; popover?: boolean; inline?: boolean; focusOnOpen?: boolean; open?: boolean; busy?: boolean; error?: string; onclose?: () => void; children: Snippet; footer?: Snippet; utility?: Snippet; }
  let { id, title, subtitle, size = 'md', popover = false, inline = false, focusOnOpen = false, open = $bindable(false), busy = false, error = '', onclose, children, footer, utility }: Props = $props();
  let panel = $state<HTMLDivElement>();
  let anchor: HTMLElement | null = null;
  let toggle: HTMLElement | null = null;
  let position = $state<{ left: number; top: number }>();
  // Management views opened by a command should be ready to type in. If
  // their controls load later, follow only while focus remains on the view.
  function enterPanel(section: HTMLElement, _busy: boolean) {
    if (!focusOnOpen || section.closest('[inert]')) return;
    function enter() {
      const field = section.querySelector<HTMLElement>('input:not([type=hidden]):enabled, select:enabled');
      (field ?? section).focus({ preventScroll: true });
    }
    enter();
    return {
      update(loading: boolean) {
        if (!loading && document.activeElement === section) enter();
      },
    };
  }
  $effect(() => {
    if (!open || inline) return;
    const previousFocus = opener();
    let observer: ResizeObserver | undefined;
    let closed = false;
    if (popover) {
      anchor = previousFocus;
      // Only a direct press makes the opener a toggle. A shortcut may have
      // been used while an unrelated button was focused.
      toggle = anchor && anchor === pressed?.element && anchor.matches('button') ? anchor : null;
      toggle?.addEventListener('click', dismissOnToggle, true);
      window.addEventListener('resize', place);
      window.addEventListener('pointerdown', dismissOnOutside, true);
    }
    document.addEventListener('keydown', dismissOnEscape);
    void tick().then(async () => {
      if (closed || !panel) return;
      // A hidden panel can't take focus, so wait for the placed one to render.
      if (popover) {
        place();
        if (typeof ResizeObserver !== 'undefined') {
          // Refit growing results without moving the input as the user narrows a search.
          observer = new ResizeObserver(() => {
            if (panel && panel.getBoundingClientRect().bottom > window.innerHeight - 8) place();
          });
          observer.observe(panel);
        }
        await tick();
        if (closed) return;
      }
      const initial = panel?.querySelector<HTMLElement>('[autofocus]:not(:disabled)')
        ?? panel?.querySelector<HTMLElement>('input:not([type=hidden]):not(:disabled), textarea:not(:disabled), select:not(:disabled)')
        ?? panel?.querySelector<HTMLElement>('button:not(:disabled)')
        ?? panel;
      initial?.focus();
    });
    return () => {
      closed = true;
      observer?.disconnect();
      toggle?.removeEventListener('click', dismissOnToggle, true);
      toggle = null;
      window.removeEventListener('resize', place);
      document.removeEventListener('keydown', dismissOnEscape);
      window.removeEventListener('pointerdown', dismissOnOutside, true);
      position = undefined;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  });
  function close() { if (!busy) { open = false; onclose?.(); } }
  /** Below the opener, flipped above when there is no room; centred near the top without one. */
  function place() {
    if (!panel) return;
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const bounds = anchor?.getBoundingClientRect();
    if (!bounds || (!bounds.width && !bounds.height)) {
      position = { left: Math.max(8, (window.innerWidth - width) / 2), top: Math.min(72, Math.max(8, window.innerHeight - height - 8)) };
      return;
    }
    const below = bounds.bottom + 6;
    const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, bounds.top - 6 - height);
    position = { left: Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8)), top };
  }
  function dismissOnToggle(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
  function dismissOnOutside(event: PointerEvent) {
    if (!(event.target instanceof Node) || panel?.contains(event.target)) return;
    if (event.button === 0 && toggle?.contains(event.target)) return;
    if (event.target instanceof Element) {
      if (event.target.closest('.context-menu')) return;
      // A second popover (e.g. Assign shortcut over Find action) owns its clicks.
      const other = event.target.closest('.modal-layer');
      if (panel && other && panel.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) return;
    }
    close();
  }
  function dismissOnEscape(event: KeyboardEvent) {
    if (event.defaultPrevented || event.key !== 'Escape' || event.isComposing || !panel) return;
    if (event.target instanceof Element && event.target.closest('.context-menu')) return;
    const dialogs = document.querySelectorAll('.modal-layer > [role="dialog"]');
    if (dialogs[dialogs.length - 1] !== panel) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }
  function handleKey(event: KeyboardEvent) {
    if (event.key !== 'Tab') return;

    const candidates = panel?.querySelectorAll<HTMLElement>(
      'button, input, textarea, select, a[href], summary, [contenteditable=true], [tabindex]',
    );
    const focusable = [...(candidates ?? [])].filter(element =>
      !element.matches(':disabled, [tabindex="-1"]') &&
      (element.checkVisibility?.({ visibilityProperty: true }) ?? element.getClientRects().length > 0),
    );
    const first = focusable[0];
    const last = focusable.at(-1);
    const current = document.activeElement;
    if (!focusable.length || !focusable.some(element => element === current)
        || (event.shiftKey ? current === first : current === last)) {
      event.preventDefault();
      (event.shiftKey ? last ?? panel : first ?? panel)?.focus();
    }
  }
</script>
{#if inline}
  <section {id} class="panel-view {size}" aria-label={title} tabindex="-1" use:enterPanel={busy}>
    <header><h2>{title}</h2>{#if subtitle}<p>{subtitle}</p>{/if}</header>
    {#if error}<div class="modal-error" role="alert" use:scrollable={error}>{error}</div>{/if}
    <div class="modal-body">{@render children()}</div>
    {#if footer || utility}<footer role="presentation">{#if utility}<div class="modal-utility">{@render utility()}</div>{/if}<div class="modal-actions">{@render footer?.()}</div></footer>{/if}
  </section>
{:else if open}
  <div class="modal-layer" class:popover-layer={popover} role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div {id} bind:this={panel} class="modal {size}" class:popover role="dialog" aria-modal={!popover} aria-label={title} tabindex="-1" onkeydown={handleKey}
      style:left={position ? `${position.left}px` : undefined} style:top={position ? `${position.top}px` : undefined}>
      <header role="presentation"><div><h2>{title}</h2>{#if subtitle}<p>{subtitle}</p>{/if}</div><IconButton label="Close" onclick={close} disabled={busy}><X size={16} /></IconButton></header>
      {#if error}<div class="modal-error" role="alert" use:scrollable={error}>{error}</div>{/if}
      <div class="modal-body">{@render children()}</div>
      {#if footer || utility}<footer role="presentation">{#if utility}<div class="modal-utility">{@render utility()}</div>{/if}<div class="modal-actions">{@render footer?.()}</div></footer>{/if}
    </div>
  </div>
{/if}
