import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { preferences } from '../../stores/preferences.svelte';
import { checkoutStore } from '../../stores/checkout.svelte';
import CommitTable from './CommitTable.svelte';

const rows = ['a', 'b', 'c'].map((id, index, ids) => ({
  id, parents: ids.slice(index + 1, index + 2), subject: id, author: 'A', date: '2026-01-01', refs: ''
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  checkoutStore.action = checkoutStore.status = null;
  preferences.rowDensity = 'standard';
});

it('moves focus and selection together and lets Shift+F10 open the focused commit menu', async () => {
  const onselect = vi.fn();
  const { container } = render(CommitTable, { rows, selected: 'b', onselect, onaction: vi.fn() });
  const buttons = container.querySelectorAll<HTMLElement>('.commit-row');
  expect(screen.getByRole('grid', { name: 'Commit history' })).toBeTruthy();
  expect(screen.getAllByRole('columnheader')).toHaveLength(4);
  expect(buttons[1].querySelectorAll('[role=gridcell]')).toHaveLength(4);
  expect([...buttons].map(button => button.tabIndex)).toEqual([-1, 0, -1]);
  buttons[1].focus();
  await fireEvent.keyDown(buttons[1], { key: ' ' });
  expect(onselect).toHaveBeenLastCalledWith(rows[1]);
  await fireEvent.keyDown(buttons[1], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(buttons[2]);
  expect(onselect).toHaveBeenLastCalledWith(rows[2]);
  await fireEvent.keyDown(buttons[2], { key: 'Home' });
  expect(document.activeElement).toBe(buttons[0]);
  expect(onselect).toHaveBeenLastCalledWith(rows[0]);
  await fireEvent.keyDown(buttons[0], { key: 'F10', shiftKey: true });
  expect(container.querySelector('[role=menu]')).toBeTruthy();
});

it('keeps graph paths continuous at each row density', async () => {
  const { container } = render(CommitTable, { rows, onselect: vi.fn(), onaction: vi.fn() });
  for (const [density, height] of [['compact', 22], ['standard', 26], ['relaxed', 32]] as const) {
    preferences.rowDensity = density;
    await tick();
    const svg = container.querySelector('.commit-graph')!;
    expect(svg.getAttribute('height')).toBe(String(height));
    expect(svg.querySelector('circle')?.getAttribute('cy')).toBe(String(height / 2));
    expect(svg.querySelector('path')?.getAttribute('d')).toMatch(new RegExp(' ' + height + '$'));
  }
});


it('updates headings and values together when moving, hiding and restoring columns', async () => {
  preferences.setLayoutCheckout('column-test');
  const { container, unmount } = render(CommitTable, { rows, onselect: vi.fn(), onaction: vi.fn() });
  const headingOrder = () => [...container.querySelectorAll('.commit-column-heading')].map(node => node.textContent?.trim());
  const rowOrder = () => [...container.querySelectorAll('.commit-row:first-of-type > :is(.date,.person,.oid)')].map(node => node.className).slice(0, 3);
  try {
    expect(headingOrder()).toEqual(['Author', 'Date', 'SHA']);
    const hash = screen.getByRole('button', { name: 'SHA' });
    await fireEvent.dragStart(hash);
    await fireEvent.drop(screen.getByRole('button', { name: 'Author' }));
    expect(headingOrder()).toEqual(['SHA', 'Author', 'Date']);
    expect(rowOrder()).toEqual(['oid', 'person', 'date']);
    await fireEvent.keyDown(hash, { key: 'F10', shiftKey: true });
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Move SHA right' }));
    expect(headingOrder()).toEqual(['Author', 'SHA', 'Date']);
    await fireEvent.contextMenu(hash);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Hide SHA' }));
    expect(headingOrder()).toEqual(['Author', 'Date']);
    const columns = screen.getByRole('button', { name: 'Commit log columns' });
    expect(document.activeElement).toBe(columns);
    await fireEvent.click(columns);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Show SHA' }));
    expect(headingOrder()).toEqual(['Author', 'SHA', 'Date']);
  } finally {
    unmount();
    preferences.resetLayout('column-test');
    preferences.setLayoutCheckout('');
  }
});

it('offers every commit action from the row menu, targeting the clicked commit', async () => {
  const onselect = vi.fn();
  const onaction = vi.fn();
  render(CommitTable, { rows, selected: 'a', head: 'a', onselect, onaction });
  await fireEvent.contextMenu(screen.getByRole('row', { name: /^c/ }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'More history actions' }));
  expect(screen.queryByRole('menuitem', { name: 'Undo latest commit…' }), 'Only HEAD can be undone').toBeNull();
  await fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Cherry-pick…' }));
  expect(onselect).toHaveBeenLastCalledWith(rows[2]);
  expect(onaction).toHaveBeenLastCalledWith('cherry-pick:c');

  await fireEvent.contextMenu(screen.getByRole('row', { name: /^a/ }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'More history actions' }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Undo latest commit…' }));
  expect(onaction).toHaveBeenLastCalledWith('undo:a');
  await fireEvent.contextMenu(screen.getByRole('row', { name: /^b/ }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'More history actions' }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Drop commit…' }));
  expect(onaction).toHaveBeenLastCalledWith('rewrite-drop:b');
});

const topic = { name: 'feat/clean-chat-titles', branch: 'feat/clean-chat-titles', ref: 'refs/heads/feat/clean-chat-titles', oid: 'b', kind: 'local' } as const;

function renderBranches() {
  checkoutStore.status = { root: '/repo', repo: 'fixture', branch: 'release/v2', head: 'a', currentRef: 'refs/heads/release/v2',
    trackedChanges: false, changedCount: 0, stagedCount: 0 };
  checkoutStore.action = { branches: [
    topic,
    { kind: 'remote', name: 'origin/topic', branch: 'origin/topic', ref: 'refs/remotes/origin/topic', oid: 'b' },
    { kind: 'local', name: 'release/v2', branch: 'release/v2', ref: 'refs/heads/release/v2', oid: 'a' },
  ] };
  const onaction = vi.fn();
  const onselect = vi.fn();
  const { container } = render(CommitTable, {
    rows: rows.map(row => ({ ...row, refs: 'tag: v1', hiddenRefs: 2 })), selected: 'a', head: 'a', onselect, onaction,
  });
  return { buttons: container.querySelectorAll<HTMLElement>('.commit-row'), onaction, onselect };
}

it('matches exact branch tips even when decorations are hidden and routes each merge by full ref', async () => {
  const { buttons, onaction } = renderBranches();
  const checkout = vi.spyOn(checkoutStore, 'switchBranch').mockResolvedValue();
  await fireEvent.contextMenu(buttons[2]);
  expect(screen.queryByText('Branch actions')).toBeNull();
  await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await fireEvent.contextMenu(buttons[0]);
  expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Checkout branch' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Merge into release/v2…' }).disabled).toBe(true);
  await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await fireEvent.contextMenu(buttons[1]);
  expect(screen.getByText('COMMIT')).toBeTruthy();
  expect(screen.getByText('HISTORY')).toBeTruthy();
  expect(screen.queryByText('Branch actions')).toBeNull();
  expect(screen.queryByText(topic.name)).toBeNull();
  await fireEvent.click(screen.getByText('Branches (2)'));
  expect(screen.getByText('COMMIT')).toBeTruthy();
  expect(screen.getByText(topic.name)).toBeTruthy();
  expect(screen.getByText('origin/topic · Remote')).toBeTruthy();
  await fireEvent.click(screen.getByText('origin/topic · Remote'));
  expect(screen.queryByText('Checkout branch')).toBeNull();
  await fireEvent.click(screen.getByText('Merge into release/v2…'));
  expect(onaction).toHaveBeenLastCalledWith('merge:refs/remotes/origin/topic');
  expect(checkout).not.toHaveBeenCalled();
  await fireEvent.contextMenu(buttons[1]);
  await fireEvent.click(screen.getByText('Branches (2)'));
  await fireEvent.click(screen.getByText(topic.name));
  await fireEvent.click(screen.getByText('Checkout branch'));
  expect(checkout).toHaveBeenCalledWith(topic.branch);
});

it('opens nested flyouts on hover and keeps the parent commands visible', async () => {
  const { buttons, onaction } = renderBranches();
  await fireEvent.contextMenu(buttons[1]);
  const parent = screen.getByText('Branches (2)');
  await fireEvent.pointerEnter(parent);
  expect(parent.getAttribute('aria-expanded')).toBe('true');
  await fireEvent.pointerEnter(screen.getByText(topic.name));
  expect(screen.getAllByRole('menu')).toHaveLength(3);
  expect(screen.getByText('COMMIT')).toBeTruthy();
  expect(onaction).not.toHaveBeenCalled();
  await fireEvent.click(screen.getByText('Merge into release/v2…'));
  expect(onaction).toHaveBeenCalledWith(`merge:${topic.ref}`);
});

it('keeps branch operations scoped to the clicked tip and dismisses a stale submenu', async () => {
  const { buttons, onaction } = renderBranches();
  for (const [name, action] of [['Rename…', 'rename'], ['Push…', 'push-branch'], ['Set upstream…', 'remote-settings'], ['Delete merged branch…', 'delete']]) {
    await fireEvent.keyDown(buttons[1], { key: 'F10', shiftKey: true });
    for (const label of ['Branches (2)', topic.name]) {
      expect(document.activeElement).toBe(screen.getByText(label));
      await fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    }
    await fireEvent.keyDown(screen.getByText('Branch actions'), { key: 'ArrowRight' });
    await fireEvent.click(screen.getByText(name));
    expect(onaction).toHaveBeenLastCalledWith(`${action}:${topic.ref}${action === 'push-branch' ? ':b' : ''}`);
  }
  await fireEvent.contextMenu(buttons[1]);
  await fireEvent.click(screen.getByText('Branches (2)'));
  await fireEvent.click(screen.getByText('origin/topic · Remote'));
  await fireEvent.click(screen.getByText('Branch actions'));
  expect(screen.queryByText('Rename…')).toBeNull();
  await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(document.activeElement).toBe(screen.getByText('Branch actions'));
  await fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(screen.getByText('origin/topic · Remote'));
  await fireEvent.click(screen.getByText(topic.name));
  await fireEvent.click(screen.getByText('Branch actions'));
  checkoutStore.action = { branches: [{ ...topic, oid: 'c' }] };
  await tick();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(buttons[1]);
});

it('returns from a long branch list to the same choice and then to the Log row', async () => {
  const { buttons, onaction } = renderBranches();
  const branches = Array.from({ length: 60 }, (_, i) => ({
    ...topic, name: `team/${i}`, branch: `team/${i}`, ref: `refs/heads/team/${i}`,
  }));
  checkoutStore.action = { branches };
  await fireEvent.contextMenu(buttons[1]);
  await fireEvent.click(screen.getByText('Branches (60)'));
  await fireEvent.keyDown(document.activeElement!, { key: 'End' });
  expect(document.activeElement).toBe(screen.getByText('team/59'));
  await fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
  await fireEvent.click(screen.getByText('Back · team/59'));
  expect(document.activeElement).toBe(screen.getByText('team/59'));
  await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(document.activeElement).toBe(screen.getByText('Branches (60)'));
  await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(document.activeElement).toBe(buttons[1]);
  expect(onaction).not.toHaveBeenCalled();
});

it('keeps a single remote directly accessible and closes when the same count hides a changed target', async () => {
  const { buttons, onaction } = renderBranches();
  const remote = checkoutStore.action!.branches![1];
  checkoutStore.action = { branches: [remote] };
  await fireEvent.contextMenu(buttons[1]);
  expect(screen.queryByText(/Branches \(/)).toBeNull();
  expect(screen.getByText('origin/topic · Remote')).toBeTruthy();
  expect(screen.queryByText('Checkout branch')).toBeNull();
  await fireEvent.click(screen.getByText('Merge into release/v2…'));
  expect(onaction).toHaveBeenCalledWith('merge:refs/remotes/origin/topic');
  checkoutStore.action = { branches: [topic, remote] };
  await fireEvent.contextMenu(buttons[1]);
  await fireEvent.click(screen.getByText('Branches (2)'));
  await fireEvent.click(screen.getByText(topic.name));
  checkoutStore.action = { branches: [{ ...topic, ref: 'refs/heads/replacement', branch: 'replacement' }, remote] };
  await tick();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(onaction).toHaveBeenCalledTimes(1);
});
