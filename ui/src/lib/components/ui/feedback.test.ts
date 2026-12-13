import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { toasts } from '../../stores/toast.svelte';
import { settingsKey } from '../../views/checkout/commands';
import KeyboardShortcutsModal from '../../modals/KeyboardShortcutsModal.svelte';
import ToastViewport from './ToastViewport.svelte';

afterEach(() => {
  cleanup();
  localStorage.removeItem(settingsKey);
  for (const item of toasts.items) toasts.dismiss(item.id);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps the latest staging receipt without losing an error or warning', async () => {
  render(ToastViewport);
  toasts.notify('Not fetched', 'error');
  toasts.notify('Paused', 'warning');
  toasts.notify('Hunk staged.', 'success');
  toasts.notify('Hunk unstaged.', 'success');
  await tick();
  expect(screen.getByRole('alert').textContent).toContain('Not fetched');
  expect(screen.getByText('Paused')).toBeTruthy();
  expect(screen.getByText('Hunk unstaged.')).toBeTruthy();
  expect(screen.queryByText('Hunk staged.')).toBeNull();
});

it('finds built-in and personal shortcuts by command or key', async () => {
  localStorage.setItem(settingsKey, JSON.stringify({ keys: { 'network:pull': 'U' } }));
  render(KeyboardShortcutsModal, { open: true });
  const filter = screen.getByRole('searchbox');
  await fireEvent.input(filter, { target: { value: 'alt+shift+u' } });
  expect(screen.getByText('Pull')).toBeTruthy();
  expect(screen.queryByText('F4')).toBeNull();
  await fireEvent.input(filter, { target: { value: 'local file' } });
  expect(screen.getByText('F4')).toBeTruthy();
  expect(screen.queryByText('Pull')).toBeNull();
  await fireEvent.input(filter, { target: { value: 'stash' } });
  expect(screen.getByText('F8 / Shift+F8')).toBeTruthy();
  await fireEvent.input(filter, { target: { value: 'esc' } });
  expect(screen.getByText('Clear the focused list filter').nextElementSibling?.textContent).toBe('Esc');
  expect(screen.getByText('Leave a dialog or editor')).toBeTruthy();
});

it.each(['MacIntel', 'Linux x86_64'])('shows splitter and tab keys for %s', async platform => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  render(KeyboardShortcutsModal, { open: true });
  expect(screen.getByText('Close focused editor tab').nextElementSibling?.textContent)
    .toBe(platform === 'MacIntel' ? 'Delete / Forward Delete' : 'Delete');
  await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'splitter' } });
  expect(screen.getByText('Home / End')).toBeTruthy();
  expect(screen.getByText('Enter or Space')).toBeTruthy();
});

it('leaves a diagnostic readable during pointer and keyboard inspection without repeating it', async () => {
  vi.useFakeTimers();
  render(ToastViewport);
  toasts.notify('Index locked', 'error');
  await tick();
  const alert = screen.getByRole('alert');
  await fireEvent.pointerEnter(alert);
  toasts.notify('Index locked', 'error');
  await vi.advanceTimersByTimeAsync(9000);
  expect(screen.getAllByRole('alert')).toEqual([alert]);
  const close = screen.getByRole<HTMLButtonElement>('button', { name: 'Dismiss notification' });
  close.focus();
  await fireEvent.pointerLeave(alert);
  await vi.advanceTimersByTimeAsync(9000);
  expect(document.activeElement).toBe(close);
  close.blur();
  await vi.advanceTimersByTimeAsync(8100);
  expect(screen.queryByRole('alert')).toBeNull();
});
