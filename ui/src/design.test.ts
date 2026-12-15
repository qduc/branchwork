import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import ActivityRail from './lib/views/checkout/ActivityRail.svelte';
import ExplorerSidebar from './lib/views/checkout/ExplorerSidebar.svelte';
import CommitTable from './lib/views/history/CommitTable.svelte';
import { checkoutStore } from './lib/stores/checkout.svelte';
import { preferences } from './lib/stores/preferences.svelte';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  checkoutStore.branches = [];
  checkoutStore.action = null;
});

describe('Branchwork design guard — see DESIGN.md before changing these workflows', () => {
  beforeEach(({ task }) => {
    onTestFailed(() => {
      const message = `Design regression: ${task.name}. See DESIGN.md and reproduce with pnpm -C ui run guard:design.`;
      console.error(process.env.GITHUB_ACTIONS ? `::error title=Branchwork interaction guard::${message}` : message);
    });
  });

  it('§1 opens Local Changes and the log directly, without an intermediate menu', async () => {
    const onview = vi.fn();
    const { rerender } = render(ActivityRail, { view: 'history', onview });
    await fireEvent.click(screen.getByRole('button', { name: 'Local changes' }));
    expect(onview).toHaveBeenCalledWith('changes');
    await rerender({ view: 'changes', onview });
    await fireEvent.click(screen.getByRole('button', { name: 'Log · Commit history' }));
    expect(onview).toHaveBeenLastCalledWith('history');
    // Management opens as a view in place, not a dialog over the checkout.
    for (const [name, view] of [['Remotes', 'remotes'], ['Worktrees', 'worktrees'], ['History backups', 'backups'], ['Incoming commits', 'incoming']]) {
      await fireEvent.click(screen.getByRole('button', { name }));
      expect(onview).toHaveBeenLastCalledWith(view);
      await rerender({ view, onview });
      expect(screen.getByRole('button', { name, pressed: true })).toBeTruthy();
    }
    expect(document.querySelector('[role=dialog]')).toBeNull();
  });

  it('§7 filters history from the sidebar without checking out a branch', async () => {
    checkoutStore.branches = ['main', 'feature'];
    checkoutStore.action = { branches: [{ kind: 'local', name: 'feature', branch: 'feature', ref: 'refs/heads/feature', oid: 'abc' }] };
    const switchBranch = vi.spyOn(checkoutStore, 'switchBranch').mockResolvedValue(undefined);
    const onfilter = vi.fn();
    render(ExplorerSidebar, { onfilter, onaction: vi.fn() });
    await fireEvent.click(screen.getByRole('button', { name: 'feature' }));
    expect(onfilter).toHaveBeenCalledWith('feature');
    expect(switchBranch, 'Browsing history must leave HEAD alone').not.toHaveBeenCalled();
  });

  it('§2 opens merge review for the invoked branch without switching branches', async () => {
    checkoutStore.branches = ['main', 'feature'];
    checkoutStore.action = { branches: [{ kind: 'local', name: 'feature', branch: 'feature', ref: 'refs/heads/feature', oid: 'abc' }] };
    const switchBranch = vi.spyOn(checkoutStore, 'switchBranch').mockResolvedValue(undefined);
    const onaction = vi.fn();
    const onfilter = vi.fn();
    render(ExplorerSidebar, { onfilter, onaction });
    await fireEvent.contextMenu(screen.getByRole('button', { name: 'feature' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: /Merge into current branch/ }));
    expect(onaction).toHaveBeenCalledWith('merge:refs/heads/feature');
    expect(switchBranch).not.toHaveBeenCalled();
    expect(onfilter).not.toHaveBeenCalled();
  });

  it.each(['pointer', 'keyboard'])('§2 targets the invoked commit and returns focus on Escape (%s)', async input => {
    const rows = ['first', 'second'].map(id => ({
      id, subject: id, parents: [], author: 'A', date: '2026-01-01', refs: ''
    }));
    let target = rows[0].id;
    const onaction = vi.fn(() => target);
    render(CommitTable, { rows, selected: target, onselect: row => target = row.id, onaction });
    const row = screen.getByRole('row', { name: /second/ });
    const open = () => input === 'pointer'
      ? fireEvent.contextMenu(row)
      : fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    row.focus();
    await open();
    await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(row);
    expect(onaction).not.toHaveBeenCalled();
    await open();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Compare' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Compare with HEAD' }));
    expect(onaction).toHaveBeenCalledWith('compare:second');
    expect(onaction).toHaveReturnedWith('second');
  });

  it('§11 restores independent layout preferences and keeps checkout drafts separate', async () => {
    preferences.setDensity('compact');
    preferences.setDiffLayout('unified');
    preferences.setPaneWidth('history', 510);
    preferences.setDraft('one', 'Work in progress');
    preferences.setDraft('two', 'Another checkout');
    vi.resetModules();
    const { preferences: restored } = await import('./lib/stores/preferences.svelte');
    expect(restored.rowDensity).toBe('compact');
    expect(restored.diffLayout).toBe('unified');
    expect(restored.paneWidths.history).toBe(510);
    expect(restored.drafts).toMatchObject({ one: 'Work in progress', two: 'Another checkout' });
  });
});
