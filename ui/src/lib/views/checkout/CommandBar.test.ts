import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkoutStore as store } from '../../stores/checkout.svelte';
import { tracking } from '../../stores/tracking.svelte';
import { BranchworkClient } from '../../api/client';
import type { NetworkReview } from '../../types/git';
import CommandBar from './CommandBar.svelte';
import { readToolbar, settingsKey } from './commands';

beforeEach(() => {
  store.status = { root: '/', repo: 'demo', branch: 'main', currentRef: 'refs/heads/main',
    changedCount: 1, stagedCount: 0, trackedChanges: true };
});
afterEach(async () => {
  cleanup();
  await tracking.load('');
  vi.unstubAllGlobals();
  store.status = null;
  store.busy = false;
  localStorage.removeItem(settingsKey);
});

it('distinguishes unknown tracking from zero and updates the same visible commands when counts change', async () => {
  render(CommandBar, { run: vi.fn(), diffAvailable: true });
  const push = screen.getByRole('button', { name: 'Push', description: 'Tracking unknown' });
  const commit = screen.getByRole('button', { name: 'Commit 0 staged' });
  expect(push.textContent).toContain('–');
  vi.spyOn(BranchworkClient.prototype, 'networkReview').mockResolvedValue({
    current: true, oid: 'abc', remote: 'origin', branch: 'main', counts: { ahead: 3, behind: 0 }
  } as NetworkReview);
  store.status = { ...store.status!, stagedCount: 2 };
  await tracking.load('repo', 'refs/heads/main', 'abc');
  expect(await screen.findByRole('button', { name: 'Push 3 outgoing', description: /origin\/main/ })).toBe(push);
  expect(screen.getByRole('button', { name: 'Pull 0 incoming' }).textContent).toContain('0');
  expect(screen.getByRole('button', { name: 'Commit 2 staged' })).toBe(commit);
});

it('keeps exact totals and shortcuts discoverable with icon-only commands', async () => {
  localStorage.setItem(settingsKey, JSON.stringify({ iconsOnly: true, keys: { commit: 'C' } }));
  store.status = { ...store.status!, stagedCount: 12345 };
  const run = vi.fn();
  render(CommandBar, { run, diffAvailable: true });
  const commit = screen.getByRole('button', { name: 'Commit 12345 staged' });
  expect(commit.closest('.compact')).toBeTruthy();
  expect(commit.title).toContain('Alt+Shift+C');
  commit.scrollIntoView = vi.fn();
  commit.focus();
  expect(commit.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  await fireEvent.click(within(commit).getByText('12345'));
  expect(run).toHaveBeenCalledWith('commit');
  run.mockClear();
  await fireEvent.keyDown(window, { code: 'KeyC', altKey: true, shiftKey: true });
  expect(run).toHaveBeenCalledWith('commit');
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
  previousVersion.order = previousVersion.order.filter(id => id !== 'previous-branch' && id !== 'cleanup');
  previousVersion.hidden = previousVersion.hidden.filter(id => id !== 'previous-branch' && id !== 'cleanup' && id !== 'tags');
  const upgraded = readToolbar(JSON.stringify(previousVersion));
  expect(upgraded.hidden).toContain('previous-branch');
  expect(upgraded.hidden).toContain('cleanup');
  expect(upgraded.hidden).not.toContain('tags');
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
  await fireEvent.contextMenu(tags);
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Assign shortcut…' }));
  const done = screen.getByRole('button', { name: 'Done' });
  await fireEvent.pointerDown(done);
  await fireEvent.click(done);
  expect(screen.queryByRole('dialog', { name: 'Shortcut for Tags' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Find action' })).toContain(tags);
  expect(document.activeElement).toBe(tags);
  expect(readToolbar(localStorage.getItem(settingsKey)).keys).toEqual({ compare: 'C', tags: 'T' });
});

it('keeps an open popover and context menu on screen after resizing', async () => {
  render(CommandBar, { run: vi.fn(), diffAvailable: true });
  const customize = screen.getByRole('button', { name: 'Customize toolbar' });
  vi.spyOn(customize, 'getBoundingClientRect').mockReturnValue(new DOMRect(970, 42, 24, 24));
  customize.focus();
  await fireEvent.click(customize);
  const settings = screen.getByRole('dialog');
  vi.spyOn(settings, 'offsetWidth', 'get').mockReturnValue(560);
  vi.spyOn(settings, 'offsetHeight', 'get').mockReturnValue(500);
  vi.stubGlobal('innerWidth', 760);
  vi.stubGlobal('innerHeight', 560);
  await fireEvent.resize(window);
  expect(settings.style.left).toBe('192px');
  expect(settings.style.top).toBe('8px');
  await fireEvent.keyDown(settings, { key: 'Escape' });
  expect(document.activeElement).toBe(customize);
  await fireEvent.contextMenu(screen.getByRole('button', { name: 'Compare' }), { clientX: 730, clientY: 530 });
  const menu = screen.getByRole('menu');
  vi.spyOn(menu, 'offsetWidth', 'get').mockReturnValue(200);
  vi.spyOn(menu, 'offsetHeight', 'get').mockReturnValue(80);
  await fireEvent.resize(window);
  expect(menu.style.left).toBe('560px');
  expect(menu.style.top).toBe('480px');
});

it('finds a safe place to work by task and prioritizes exact command names', async () => {
  const run = vi.fn();
  render(CommandBar, { run, diffAvailable: false, searchAvailable: false });
  for (const [text, id] of [
    ['unstage', 'changes'], ['commit history', 'history'], ['find file', 'tree'], ['publish', 'network:push'],
    ['Manage branches', 'branch-picker'], ['Create tag…', 'tags'], ['Git merge', 'merge'],
    ['Clean up merged branches…', 'cleanup'], ['git cleanup', 'cleanup'], ['delete merged branches', 'cleanup']
  ]) {
    await fireEvent.keyDown(window, { code: 'KeyP', ctrlKey: true, shiftKey: true });
    const search = screen.getByRole('searchbox');
    await fireEvent.input(search, { target: { value: text } });
    await fireEvent.keyDown(search, { key: 'Enter' });
    expect(run).toHaveBeenCalledExactlyOnceWith(id);
    run.mockClear();
  }
  await fireEvent.click(screen.getByRole('button', { name: /^Find action/ }));
  const search = screen.getByRole('searchbox');
  await fireEvent.input(search, { target: { value: 'focus search' } });
  expect(screen.getByText('Open Log or Local Changes first')).toBeTruthy();
  await fireEvent.input(search, { target: { value: 'unknown' } });
  expect(search.hasAttribute('aria-activedescendant')).toBe(false);
});

it('follows the moved command by keyboard and can undo a toolbar reset', async () => {
  render(CommandBar, { run: vi.fn(), diffAvailable: true });
  await fireEvent.click(screen.getByRole('button', { name: 'Customize toolbar' }));
  const down = screen.getByRole('button', { name: 'Move Pull down' });
  down.focus();
  await fireEvent.click(down);
  expect(document.activeElement).toBe(down);
  const up = screen.getByRole('button', { name: 'Move Pull up' });
  await fireEvent.click(up);
  expect(document.activeElement).toBe(down);
  await fireEvent.change(screen.getByLabelText('Shortcut for Pull'), { target: { value: 'U' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Reset toolbar and shortcuts' }));
  expect(readToolbar(localStorage.getItem(settingsKey)).keys).toEqual({});
  await fireEvent.click(screen.getByRole('button', { name: 'Undo reset' }));
  expect(readToolbar(localStorage.getItem(settingsKey)).keys).toEqual({ 'network:pull': 'U' });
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
