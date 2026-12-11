<script lang="ts">
  import { X } from '@lucide/svelte';
  import { onMount, tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import IconButton from './IconButton.svelte';
  interface Props { id?: string; title: string; subtitle?: string; size?: 'sm' | 'md' | 'lg' | 'xl' | 'fullscreen'; open?: boolean; busy?: boolean; error?: string; onclose?: () => void; children: Snippet; footer?: Snippet; }
  let { id, title, subtitle, size = 'md', open = $bindable(false), busy = false, error = '', onclose, children, footer }: Props = $props();
  let panel = $state<HTMLDivElement>();
  let previousFocus: HTMLElement | null = null;
  $effect(() => {
    if (!open) return;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void tick().then(() => {
      const initial = panel?.querySelector<HTMLElement>('[autofocus]:not(:disabled)')
        ?? panel?.querySelector<HTMLElement>('input:not([type=hidden]):not(:disabled), textarea:not(:disabled), select:not(:disabled)')
        ?? panel?.querySelector<HTMLElement>('button:not(:disabled)')
        ?? panel;
      initial?.focus();
    });
    return () => previousFocus?.isConnected && previousFocus.focus({ preventScroll: true });
  });
  function close() { if (!busy) { open = false; onclose?.(); } }
  onMount(() => {
    const escape = (event: KeyboardEvent) => {
      if (open && event.key === 'Escape') { event.preventDefault(); close(); }
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  });
</script>
{#if open}
  <div class="modal-layer" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div {id} bind:this={panel} class="modal {size}" role="dialog" aria-modal="true" aria-label={title} tabindex="-1" onkeydown={(event) => {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') {
        const focusable = [...(panel?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? [])];
        const first = focusable[0]; const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
      <header><div><h2>{title}</h2>{#if subtitle}<p>{subtitle}</p>{/if}</div><IconButton label="Close" onclick={close} disabled={busy}><X size={16} /></IconButton></header>
      {#if error}<div class="modal-error" role="alert">{error}</div>{/if}
      <div class="modal-body">{@render children()}</div>
      {#if footer}<footer>{@render footer()}</footer>{/if}
    </div>
  </div>
{/if}
