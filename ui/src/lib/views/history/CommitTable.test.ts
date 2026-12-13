import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { preferences } from '../../stores/preferences.svelte';
import CommitTable from './CommitTable.svelte';

const rows = ['a', 'b', 'c'].map((id, index, ids) => ({
  id, parents: ids.slice(index + 1, index + 2), subject: id, author: 'A', date: '2026-01-01', refs: ''
}));

afterEach(() => {
  cleanup();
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
  expect(screen.queryByRole('menuitem', { name: 'Undo latest commit…' }), 'Only HEAD can be undone').toBeNull();
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Cherry-pick…' }));
  expect(onselect).toHaveBeenLastCalledWith(rows[2]);
  expect(onaction).toHaveBeenLastCalledWith('cherry-pick:c');

  await fireEvent.contextMenu(screen.getByRole('row', { name: /^a/ }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Undo latest commit…' }));
  expect(onaction).toHaveBeenLastCalledWith('undo:a');
  await fireEvent.contextMenu(screen.getByRole('row', { name: /^b/ }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Drop commit…' }));
  expect(onaction).toHaveBeenLastCalledWith('rewrite-drop:b');
});
