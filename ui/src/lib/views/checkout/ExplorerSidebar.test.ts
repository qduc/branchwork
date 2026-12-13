import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from '../../api/client';
import { checkoutStore } from '../../stores/checkout.svelte';
import { preferences } from '../../stores/preferences.svelte';
import type { BranchTarget } from '../../types/git';
import ExplorerSidebar from './ExplorerSidebar.svelte';
import { branchSidebarSettings, observeBranch, switchPreviousBranch } from './branchSidebar.svelte';

const main: BranchTarget = { name: 'main', branch: 'main', ref: 'refs/heads/main', kind: 'local', oid: 'first' };
const topic: BranchTarget = { name: 'fix/parser', branch: 'fix/parser', ref: 'refs/heads/fix/parser', kind: 'local', oid: 'second' };
const remote: BranchTarget = { name: 'origin/main', branch: 'origin/main', ref: 'refs/remotes/origin/main', kind: 'remote', oid: 'third' };
const statuses = [
  { ref: main.ref, oid: main.oid, merged: true, worktree: '/active', ahead: 3, behind: 0 },
  { ref: topic.ref, oid: topic.oid, merged: false, worktree: '/other', ahead: 0, behind: 2 },
  { ref: remote.ref, oid: remote.oid, merged: true, worktree: '' },
];

beforeEach(() => {
  checkoutStore.id = 'sidebar-test';
  checkoutStore.branches = [main.name, topic.name, remote.name];
  checkoutStore.action = { branches: [main, topic, remote] };
  checkoutStore.status = {
    root: '/active', repo: 'fixture', branch: 'main', head: main.oid, currentRef: main.ref,
    trackedChanges: false, changedCount: 0, stagedCount: 0,
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  checkoutStore.id = '';
  checkoutStore.action = checkoutStore.status = null;
  checkoutStore.branches = [];
  preferences.checkoutState = {};
  localStorage.removeItem('branchwork.branches.sidebar-test');
});

it('configures the invoked section, groups nested names, and preserves expansion across reopen', async () => {
  vi.spyOn(BranchworkClient.prototype, 'branchSummary').mockResolvedValue({ head: main.oid, branches: statuses });
  const onfilter = vi.fn();
  const props = { onaction: vi.fn(), onfilter };
  const sidebar = render(ExplorerSidebar, props);
  const local = screen.getByRole('button', { name: /Local 2/ });
  await fireEvent.keyDown(local, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Group branches by slash' }));
  expect(screen.getByRole('button', { name: /^fix\/parser/ }).textContent).toContain('parser');
  await fireEvent.click(screen.getByRole('button', { name: 'fix' }));
  expect(screen.queryByRole('button', { name: /^fix\/parser/ })).toBeNull();
  sidebar.unmount();
  render(ExplorerSidebar, props);
  expect(screen.getByRole('button', { name: 'fix' }).getAttribute('aria-expanded')).toBe('false');
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find branch' }), { target: { value: 'parser' } });
  await fireEvent.click(screen.getByRole('button', { name: /^fix\/parser/ }));
  expect(onfilter).toHaveBeenCalledWith('fix/parser');
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find branch' }), { target: { value: '' } });
  expect(screen.getByRole('button', { name: 'fix' }).getAttribute('aria-expanded')).toBe('false');
});

it('filters using a single batched snapshot and exposes worktree occupancy while browsing', async () => {
  const read = vi.spyOn(BranchworkClient.prototype, 'branchSummary').mockResolvedValue({ head: main.oid, branches: statuses });
  const switched = vi.spyOn(checkoutStore, 'switchBranch').mockResolvedValue(undefined);
  render(ExplorerSidebar, { onaction: vi.fn(), onfilter: vi.fn() });
  const occupied = 'fix/parser ↓2, checked out in another worktree';
  const current = 'main HEAD ↑3, checked-out branch';
  const topic = await screen.findByRole('button', { name: occupied, description: /0 ahead, 2 behind upstream/ });
  expect(topic.textContent).toContain('↓2');
  expect(screen.getByRole('button', { name: current, description: /3 ahead, 0 behind upstream/ }).textContent).toContain('HEAD');
  await fireEvent.contextMenu(topic);
  expect((screen.getByRole('menuitem', { name: 'Checkout' }) as HTMLButtonElement).disabled).toBe(true);
  await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await fireEvent.click(screen.getByRole('button', { name: 'Configure branches' }));
  await fireEvent.change(screen.getByRole('combobox', { name: 'Merge status' }), { target: { value: 'unmerged' } });
  expect(screen.queryByRole('button', { name: current })).toBeNull();
  expect(screen.getByRole('button', { name: occupied })).toBeTruthy();
  await fireEvent.change(screen.getByRole('combobox', { name: 'Merge status' }), { target: { value: 'merged' } });
  await fireEvent.change(screen.getByRole('combobox', { name: 'Branches' }), { target: { value: 'remote' } });
  expect(screen.getByRole('button', { name: 'origin/main' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: current })).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
  expect(switched).not.toHaveBeenCalled();
});

it('remembers favorites by ref and tracks previous checkouts independently of the log filter', async () => {
  vi.spyOn(BranchworkClient.prototype, 'branchSummary').mockResolvedValue({
    head: main.oid,
    branches: statuses.map(status => status.ref === topic.ref ? { ...status, worktree: '' } : status),
  });
  const switched = vi.spyOn(checkoutStore, 'switchBranch').mockResolvedValue(undefined);
  observeBranch('sidebar-test', topic.ref);
  observeBranch('sidebar-test', main.ref);
  render(ExplorerSidebar, { onaction: vi.fn(), onfilter: vi.fn(), branch: topic.name });
  await fireEvent.contextMenu(screen.getByRole('button', { name: /^fix\/parser/ }));
  await fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Add to favorites' }));
  expect(screen.getByRole('button', { name: /Favorites 1/ })).toBeTruthy();
  expect(branchSidebarSettings('sidebar-test').favorites).toEqual([topic.ref]);
  await switchPreviousBranch();
  expect(switched).toHaveBeenCalledWith(topic.branch);
  expect(branchSidebarSettings('sidebar-test').recent).toEqual([main.ref, topic.ref]);
  preferences.checkoutState = {};
  expect(branchSidebarSettings('sidebar-test').favorites).toEqual([topic.ref]);
  expect(branchSidebarSettings('sidebar-test').recent).toEqual([]);
});

it('lists tags and stashes in the sidebar and opens each object from its row', async () => {
  vi.spyOn(BranchworkClient.prototype, 'branchSummary').mockResolvedValue({ head: main.oid, branches: statuses });
  const tags = Array.from({ length: 12 }, (_, i) => ({ name: `v1.${i}`, id: `tag${i}`.padEnd(40, '0') }));
  vi.spyOn(BranchworkClient.prototype, 'tags').mockResolvedValue({ items: tags, exact: null, total: 12, matches: 12, offset: 0, version: '1' });
  vi.spyOn(BranchworkClient.prototype, 'stashes').mockResolvedValue([{ id: 'stashoid', slot: 'stash@{0}', title: 'WIP on main' }] as never);
  const onaction = vi.fn();
  render(ExplorerSidebar, { onaction });

  await fireEvent.click(screen.getByRole('button', { name: 'Tags' }));
  await fireEvent.click(await screen.findByRole('button', { name: /v1\.0/ }));
  expect(onaction).toHaveBeenLastCalledWith(`show-commit:${tags[0].id}`);
  expect(screen.queryByRole('button', { name: /v1\.11/ }), 'The sidebar lists only the newest tags').toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'All 12 tags…' }));
  expect(onaction).toHaveBeenLastCalledWith('tags');

  await fireEvent.click(screen.getByRole('button', { name: 'Stashes' }));
  await fireEvent.click(await screen.findByRole('button', { name: /WIP on main/ }));
  expect(onaction).toHaveBeenLastCalledWith('stashes:stashoid');
});

it('uses Enter to filter the log and recovers from an empty filter without losing grouping', async () => {
  vi.spyOn(BranchworkClient.prototype, 'branchSummary').mockResolvedValue({ head: main.oid, branches: statuses });
  const onfilter = vi.fn();
  render(ExplorerSidebar, { onaction: vi.fn(), onfilter });
  await fireEvent.click(screen.getByRole('button', { name: 'Configure branches' }));
  await fireEvent.click(screen.getByLabelText('Group by slash'));
  const input = screen.getByLabelText('Find branch');
  await fireEvent.input(input, { target: { value: 'main' } });
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(onfilter).toHaveBeenCalledWith('main');
  await fireEvent.keyDown(input, { key: 'Escape' });
  expect((input as HTMLInputElement).value).toBe('');
  await fireEvent.change(screen.getByRole('combobox', { name: 'Branches' }), { target: { value: 'remote' } });
  await fireEvent.input(input, { target: { value: 'parser' } });
  await fireEvent.click(await screen.findByRole('button', { name: 'Clear branch filters' }));
  expect(document.activeElement).toBe(input);
  expect(screen.getByRole('button', { name: 'fix' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: /Remote 1/ }));
  expect(screen.getByRole('button', { name: 'origin/main' })).toBeTruthy();
});

it('reveals actions on pointer entry or keyboard focus and keeps the focused action when the pointer leaves', async () => {
  vi.spyOn(BranchworkClient.prototype, 'branchSummary').mockResolvedValue({ head: main.oid, branches: [] });
  const onaction = vi.fn();
  render(ExplorerSidebar, { onaction, onfilter: vi.fn() });
  const branch = screen.getByRole('button', { name: topic.name });
  const row = branch.closest('.branch-row')!;
  const compare = { name: 'Compare fix/parser with HEAD' };
  expect(screen.queryByRole('button', compare)).toBeNull();
  await fireEvent.pointerEnter(row);
  const button = screen.getByRole('button', compare);
  await fireEvent.click(button);
  expect(onaction).toHaveBeenCalledWith('compare:fix/parser');
  await fireEvent.pointerLeave(row);
  expect(button.isConnected).toBe(false);

  branch.focus();
  const checkout = await screen.findByRole('button', { name: 'Checkout fix/parser' });
  checkout.focus();
  await fireEvent.pointerEnter(row);
  await fireEvent.pointerLeave(row);
  expect(document.activeElement).toBe(checkout);
  await fireEvent.keyDown(checkout, { key: 'F10', shiftKey: true });
  const menu = screen.getByRole('menu', { name: topic.name });
  await fireEvent.keyDown(menu, { key: 'Escape' });
  expect(document.activeElement).toBe(checkout);
});
