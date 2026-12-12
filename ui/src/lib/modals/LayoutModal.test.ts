import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import SplitPanes from '../components/ui/SplitPanes.svelte';
import { preferences } from '../stores/preferences.svelte';
import LayoutModal from './LayoutModal.svelte';

afterEach(() => {
  cleanup();
  preferences.setLayoutCheckout('');
  vi.restoreAllMocks();
});

it('saves a checkout layout and resets to personal defaults without changing checkout state', async () => {
  preferences.setDensity('relaxed');
  preferences.setDiffLayout('split');
  preferences.setDraft('one', 'Keep this draft');
  preferences.rememberCheckout('one', { branch: 'main', diff: { file: 'app.ts', area: 'staged' } });
  preferences.setLayoutCheckout('one');
  const onview = vi.fn();
  const { rerender } = render(LayoutModal, { open: true, checkoutId: 'one', view: 'history', onview });

  await fireEvent.click(screen.getByRole('button', { name: 'Commit' }));
  expect(onview).toHaveBeenCalledWith('changes');
  expect(preferences.diffLayout).toBe('unified');
  expect(preferences.drawerCollapsed).toBe(true);
  await rerender({ view: 'changes' });
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Author' }));
  preferences.moveLogColumn('hash', 'date');
  await fireEvent.change(screen.getByRole('spinbutton', { name: 'Local changes list width' }), { target: { value: '420' } });
  await fireEvent.input(screen.getByRole('textbox', { name: 'Layout name' }), { target: { value: 'Release' } });
  await fireEvent.submit(screen.getByRole('textbox', { name: 'Layout name' }).closest('form')!);
  await fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Layout name' }), { target: { value: 'Triage' } });
  await fireEvent.submit(screen.getByRole('textbox', { name: 'Layout name' }).closest('form')!);
  expect(preferences.customLayoutNames('one')).toEqual(['Release', 'Triage']);

  preferences.setLayoutCheckout('two');
  await rerender({ checkoutId: 'two' });
  expect(preferences.rowDensity).toBe('relaxed');
  expect(preferences.logColumns.author).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Load layout' }).disabled).toBe(true);

  preferences.setLayoutCheckout('one');
  await rerender({ checkoutId: 'one', view: 'history' });
  await fireEvent.click(screen.getByRole('button', { name: 'Reset to personal defaults' }));
  expect(preferences.diffLayout).toBe('split');
  expect(preferences.logColumns.author).toBe(true);
  expect(preferences.drafts.one).toBe('Keep this draft');
  expect(preferences.checkoutState.one).toEqual({ branch: 'main', diff: { file: 'app.ts', area: 'staged' } });
  await fireEvent.change(screen.getByRole('combobox', { name: 'Saved layouts' }), { target: { value: 'Release' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Load layout' }));
  await fireEvent.change(screen.getByRole('combobox', { name: 'Saved layouts' }), { target: { value: 'Triage' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Delete layout' }));
  expect(preferences.customLayoutNames('one')).toEqual(['Release']);
  expect(onview).toHaveBeenCalledTimes(2);
  expect(onview).toHaveBeenLastCalledWith('changes');
  expect(preferences.logColumns.author).toBe(false);
  expect(preferences.paneWidths.changes).toBe(420);

  vi.resetModules();
  const { preferences: reopened } = await import('../stores/preferences.svelte');
  reopened.setLayoutCheckout('one');
  expect(reopened.diffLayout).toBe('split');
  expect(reopened.loadCustomLayout('one', 'Release')).toBe('changes');
  expect(reopened.diffLayout).toBe('unified');
  expect(reopened.paneWidths.changes).toBe(420);
  expect(reopened.logColumnOrder).toEqual(['author', 'hash', 'date']);
});

it('updates a mounted pane when a layout supersedes keyboard resizing', async () => {
  preferences.setLayoutCheckout('panes');
  preferences.applyLayoutPreset('panes', 'Commit');
  const pane = createRawSnippet(() => ({ render: () => '<span>Preview</span>' }));
  const { container } = render(SplitPanes, { first: pane, second: pane, storageKey: 'changes', horizontal: true });
  const root = container.querySelector('.split-panes') as HTMLElement;
  const first = container.querySelector('.split-first') as HTMLElement;
  vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 600));

  expect(first.style.width).toContain('360px');
  await fireEvent.keyDown(screen.getByRole('button', { name: 'Resize panes' }), { key: 'ArrowRight' });
  expect(first.style.width).toContain('376px');
  await fireEvent.dblClick(screen.getByRole('button', { name: 'Resize panes' }));
  expect(first.style.width).toContain('300px');
  preferences.editLayout('panes', { paneWidths: { changes: 440 } });
  await tick();
  expect(first.style.width).toContain('440px');
  await fireEvent.keyDown(screen.getByRole('button', { name: 'Resize panes' }), { key: 'Enter' });
  expect(first.style.width).toContain('300px');
});

it('uses defaults for missing or invalid saved layout values', async () => {
  localStorage.setItem('branchwork.row-spacing', JSON.stringify('unknown'));
  localStorage.setItem('branchwork.custom-layouts', JSON.stringify({
    partial: {
      view: 'deleted-view',
      settings: {
        diffLayout: 'split',
        drawerCollapsed: 1,
        paneWidths: { history: -50, changes: 450 },
        logColumns: { hash: false, author: 'hidden' },
      },
    },
    invalid: { settings: [] },
  }));

  vi.resetModules();
  const { preferences: reopened } = await import('../stores/preferences.svelte');
  reopened.setLayoutCheckout('partial');
  expect(reopened.customLayoutNames('invalid')).toEqual([]);
  expect(reopened.customLayoutNames('partial')).toEqual(['Custom']);
  expect(reopened.loadCustomLayout('partial', 'Custom')).toBeUndefined();
  expect(reopened.rowDensity).toBe('standard');
  expect(reopened.diffLayout).toBe('split');
  expect(reopened.drawerCollapsed).toBe(false);
  expect(reopened.paneWidths).toEqual({ changes: 450 });
  expect(reopened.logColumns).toEqual({ hash: false, author: true, date: true });
});
