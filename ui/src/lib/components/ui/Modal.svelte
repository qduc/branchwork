<script lang="ts">
  import { X } from '@lucide/svelte';
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import IconButton from './IconButton.svelte';
  interface Props { id?: string; title: string; subtitle?: string; size?: 'sm' | 'md' | 'lg' | 'xl' | 'fullscreen'; open?: boolean; busy?: boolean; error?: string; onclose?: () => void; children: Snippet; footer?: Snippet; }
  let { id, title, subtitle, size = 'md', open = $bindable(false), busy = false, error = '', onclose, children, footer }: Props = $props();
  let panel = $state<HTMLDivElement>();
  let previousFocus: HTMLElement | null = null;
  $effect(() => {
    if (!open) return;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.addEventListener('keydown', dismissOnEscape);
    void tick().then(() => {
      const initial = panel?.querySelector<HTMLElement>('[autofocus]:not(:disabled)')
        ?? panel?.querySelector<HTMLElement>('input:not([type=hidden]):not(:disabled), textarea:not(:disabled), select:not(:disabled)')
        ?? panel?.querySelector<HTMLElement>('button:not(:disabled)')
        ?? panel;
      initial?.focus();
    });
    return () => {
      document.removeEventListener('keydown', dismissOnEscape);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  });
  function close() { if (!busy) { open = false; onclose?.(); } }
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
{#if open}
  <div class="modal-layer" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div {id} bind:this={panel} class="modal {size}" role="dialog" aria-modal="true" aria-label={title} tabindex="-1" onkeydown={handleKey}>
      <header><div><h2>{title}</h2>{#if subtitle}<p>{subtitle}</p>{/if}</div><IconButton label="Close" onclick={close} disabled={busy}><X size={16} /></IconButton></header>
      {#if error}<div class="modal-error" role="alert">{error}</div>{/if}
      <div class="modal-body">{@render children()}</div>
      {#if footer}<footer>{@render footer()}</footer>{/if}
    </div>
  </div>
{/if}
