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
  expect((await screen.findByRole('button', { name: /fix\/parser, checked out in another worktree/ })).textContent).toContain('↓2');
  expect(screen.getByRole('button', { name: /main, checked-out branch/ }).textContent).toContain('HEAD');
  await fireEvent.contextMenu(screen.getByRole('button', { name: /fix\/parser, checked out in another worktree/ }));
  expect((screen.getByRole('menuitem', { name: 'Checkout' }) as HTMLButtonElement).disabled).toBe(true);
  await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await fireEvent.click(screen.getByRole('button', { name: 'Configure branches' }));
  await fireEvent.change(screen.getByRole('combobox', { name: 'Merge status' }), { target: { value: 'unmerged' } });
  expect(screen.queryByRole('button', { name: /main, checked-out branch/ })).toBeNull();
  expect(screen.getByRole('button', { name: /fix\/parser, checked out in another worktree/ })).toBeTruthy();
  await fireEvent.change(screen.getByRole('combobox', { name: 'Merge status' }), { target: { value: 'merged' } });
  await fireEvent.change(screen.getByRole('combobox', { name: 'Branches' }), { target: { value: 'remote' } });
  expect(screen.getByRole('button', { name: 'origin/main' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /main, checked-out branch/ })).toBeNull();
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
