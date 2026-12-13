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
  expect(screen.getByText('Delete “Triage”?')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Saved layouts' }));
  expect(preferences.customLayoutNames('one')).toEqual(['Release', 'Triage']);
  await fireEvent.click(screen.getByRole('button', { name: 'Delete layout' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Saved layouts' }));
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
  const resize = screen.getByRole('button', { name: 'Resize panes' });
  expect(await fireEvent.keyDown(resize, { key: 'ArrowLeft', altKey: true })).toBe(true);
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

it.each([true, false])('explains and honors the splitter limits and resets (horizontal=%s)', async horizontal => {
  const pane = createRawSnippet(() => ({ render: () => '<span>Preview</span>' }));
  const { container } = render(SplitPanes, { first: pane, second: pane, storageKey: 'changes', horizontal });
  vi.spyOn(container.querySelector('.split-panes')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 600));
  const resize = screen.getByRole('button', { name: 'Resize panes', description: /Home and End.*Enter or Space/ });
  expect(resize.title).toMatch(/Home and End.*Enter or Space/);
  const arrows = horizontal ? 'ArrowLeft ArrowRight' : 'ArrowUp ArrowDown';
  expect(resize.getAttribute('aria-keyshortcuts')).toBe(arrows + ' Home End Enter Space');
  resize.focus();
  await fireEvent.keyDown(resize, { key: 'Home' });
  expect(preferences.paneWidths.changes).toBe(horizontal ? 220 : 180);
  await fireEvent.keyDown(resize, { key: 'End' });
  expect(preferences.paneWidths.changes).toBe(horizontal ? 820 : 420);
  expect(await fireEvent.keyDown(resize, { key: ' ' })).toBe(false);
  expect(preferences.paneWidths.changes).toBeUndefined();
  expect(document.activeElement).toBe(resize);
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

it('distinguishes temporary layout changes from saved ones and retries after storage recovers', async () => {
  const id = 'limited';
  preferences.setLayoutCheckout(id);
  render(LayoutModal, { open: true, checkoutId: id, view: 'history', onview: vi.fn() });
  const save = async (value: string) => {
    const name = screen.getByRole('textbox', { name: 'Layout name' });
    await fireEvent.input(name, { target: { value } });
    await fireEvent.submit(name.closest('form')!);
  };
  await save('Original');
  expect(screen.getByText('Saved “Original”.')).toBeTruthy();
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Delete layout' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
  expect(screen.getByRole('alert').textContent).toMatch(/may return/);
  expect(screen.queryByText('Deleted “Original”.')).toBeNull();
  expect(preferences.customLayoutNames(id)).toEqual([]);
  await save('Working');
  expect(screen.getByRole('alert').textContent).toMatch(/lost when you reload/);
  expect(screen.queryByText('Saved “Working”.')).toBeNull();
  expect(preferences.customLayoutNames(id)).toEqual(['Working']);
  full.mockRestore();

  vi.resetModules();
  const { preferences: other } = await import('../stores/preferences.svelte');
  expect(other.customLayoutNames(id)).toEqual(['Original']);
  other.saveCustomLayout(id, 'Other window');
  await save('Recovered');
  expect(screen.getByText('Saved “Recovered”.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  vi.resetModules();
  const { preferences: reopened } = await import('../stores/preferences.svelte');
  expect(reopened.customLayoutNames(id)).toEqual(['Other window', 'Working', 'Recovered']);
});

it('preserves changes in other tabs without restoring their deleted layouts', async () => {
  preferences.saveCustomLayout('alpha', 'Old');
  vi.resetModules();
  const { preferences: other } = await import('../stores/preferences.svelte');
  preferences.deleteCustomLayout('alpha', 'Old');
  preferences.saveCustomLayout('alpha', 'New');
  other.saveCustomLayout('beta', 'Second');
  expect(other.customLayoutNames('alpha')).toEqual(['New']);
  expect(preferences.saveCustomLayout('beta', 'Second')).toBe('duplicate');
  const denied = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('Disabled', 'SecurityError');
  });
  expect(preferences.saveCustomLayout('alpha', 'Temporary')).toBe('temporary');
  expect(preferences.customLayoutNames('alpha')).toEqual(['New', 'Temporary']);
  denied.mockRestore();
  vi.resetModules();
  const { preferences: reopened } = await import('../stores/preferences.svelte');
  expect(reopened.customLayoutNames('alpha')).toEqual(['New']);
  expect(reopened.customLayoutNames('beta')).toEqual(['Second']);
});
