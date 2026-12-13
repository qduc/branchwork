import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkoutStore as store } from '../../stores/checkout.svelte';
import CommandBar from './CommandBar.svelte';
import { readToolbar, settingsKey } from './commands';

beforeEach(() => {
  store.status = { root: '/', repo: 'demo', branch: 'main', currentRef: 'refs/heads/main',
    changedCount: 1, stagedCount: 0, trackedChanges: true };
});
afterEach(() => {
  cleanup();
  store.status = null;
  store.busy = false;
  localStorage.removeItem(settingsKey);
});

it('starts each daily workflow directly and prevents conflicting writes while busy', async () => {
  const run = vi.fn();
  render(CommandBar, { run, diffAvailable: true });
  const buttons = screen.getByRole('group', { name: 'Git actions' }).querySelectorAll('[data-command]');
  for (const button of buttons) await fireEvent.click(button);
  expect(run.mock.calls.flat()).toEqual(['network:pull', 'network:push', 'commit', 'merge', 'compare', 'diff']);
  store.busy = true;
  await screen.findByRole('button', { name: 'Push' });
  expect([...buttons].map(button => button.getAttribute('aria-disabled') === 'true')).toEqual([true, true, true, true, false, false]);
});

it('keeps a hidden action available through its saved shortcut and Find action', async () => {
  const run = vi.fn();
  const { unmount } = render(CommandBar, { run, diffAvailable: false });
  await fireEvent.click(screen.getByRole('button', { name: 'Customize toolbar' }));
  const settings = within(screen.getByRole('dialog'));
  await fireEvent.click(settings.getByRole('checkbox', { name: 'Pull' }));
  await fireEvent.change(settings.getByLabelText('Shortcut for Pull'), { target: { value: 'U' } });
  await unmount();
  render(CommandBar, { run, diffAvailable: false });
  expect(screen.queryByRole('button', { name: 'Pull' })).toBeNull();
  await fireEvent.keyDown(window, { code: 'KeyU', altKey: true, shiftKey: true });
  expect(run).toHaveBeenCalledWith('network:pull');
  await fireEvent.keyDown(window, { code: 'KeyP', ctrlKey: true, shiftKey: true });
  const search = screen.getByRole('searchbox');
  await fireEvent.input(search, { target: { value: 'pull' } });
  await fireEvent.keyDown(search, { key: 'Enter' });
  expect(run.mock.calls.flat()).toEqual(['network:pull', 'network:pull']);
});

it('recovers defaults and removes duplicate or obsolete saved commands and keys', () => {
  expect(readToolbar('{')).toEqual(readToolbar());
  const config = readToolbar(JSON.stringify({ order: ['diff', 'obsolete', 'diff'], keys: { diff: 'D', merge: 'D' } }));
  expect(config.order[0]).toBe('diff');
  expect(config.order).toHaveLength(readToolbar().order.length);
  expect(config.keys).toEqual({ merge: 'D' });
  const previousVersion = readToolbar();
  previousVersion.order = previousVersion.order.filter(id => id !== 'previous-branch');
  previousVersion.hidden = previousVersion.hidden.filter(id => id !== 'previous-branch' && id !== 'tags');
  expect(readToolbar(JSON.stringify(previousVersion)).hidden).toContain('previous-branch');
  expect(readToolbar(JSON.stringify(previousVersion)).hidden).not.toContain('tags');
});


it('assigns a shortcut from a command context menu without running it or customizing visibility', async () => {
  const run = vi.fn();
  render(CommandBar, { run, diffAvailable: true });
  const compare = screen.getByRole('button', { name: 'Compare' });
  compare.focus();
  await fireEvent.contextMenu(compare);
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Assign shortcut…' }));
  const dialog = screen.getByRole('dialog', { name: 'Shortcut for Compare' });
  await fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'C' } });
  await fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
  expect(run).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(compare);
  await fireEvent.keyDown(window, { code: 'KeyC', altKey: true, shiftKey: true });
  expect(run).toHaveBeenCalledWith('compare');
  expect(readToolbar(localStorage.getItem(settingsKey)).hidden).toEqual(readToolbar().hidden);

  await fireEvent.click(screen.getByRole('button', { name: /^Find action/ }));
  await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'Tags' } });
  const tags = screen.getByRole('button', { name: 'Tags' });
  tags.focus();
  await fireEvent.keyDown(tags, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Assign shortcut…' }));
  const tagsDialog = screen.getByRole('dialog', { name: 'Shortcut for Tags' });
  expect(within(tagsDialog).getByRole<HTMLOptionElement>('option', { name: 'Alt+Shift+C' }).disabled).toBe(true);
  await fireEvent.change(within(tagsDialog).getByRole('combobox'), { target: { value: 'T' } });
  await fireEvent.keyDown(within(tagsDialog).getByRole('combobox'), { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Shortcut for Tags' })).toBeNull();
  expect(document.activeElement).toBe(tags);
  expect(readToolbar(localStorage.getItem(settingsKey)).keys).toEqual({ compare: 'C', tags: 'T' });
});

it('opens preferences beside their button and dismisses them with a click elsewhere', async () => {
  render(CommandBar, { run: vi.fn(), diffAvailable: true });
  const customize = screen.getByRole('button', { name: 'Customize toolbar' });
  customize.focus();
  await fireEvent.click(customize);
  const settings = await screen.findByRole('dialog', { name: 'Customize toolbar' });
  expect(settings.getAttribute('aria-modal'), 'A preference popover leaves the page usable').toBe('false');
  expect(settings.closest('.popover-layer')).toBeTruthy();
  await fireEvent.pointerDown(settings);
  expect(screen.getByRole('dialog', { name: 'Customize toolbar' })).toBeTruthy();
  await fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('dialog', { name: 'Customize toolbar' })).toBeNull();
  expect(document.activeElement).toBe(customize);
});
