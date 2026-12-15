import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../../stores/checkout.svelte';
import { preferences } from '../../stores/preferences.svelte';
import { router } from '../../stores/router.svelte';
import { openDiffTab, hideDiffTabs, type CommitDiffEntry } from '../../stores/diffTabs.svelte';
import HistoryView from './HistoryView.svelte';

const commit = (id: string) => ({ id, parents: [], author: 'Author', subject: id, date: '2026-01-01', refs: '' });

function mockReads(files = [{ path: 'src/one.ts' }, { path: 'src/two.ts' }]) {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const url = new URL(path, window.location.href);
    if (url.pathname.endsWith('/history')) {
      const otherCheckout = url.pathname.includes('/other-log/');
      if (url.searchParams.get('q') === 'missing') return Response.json({ rows: [] });
      if (url.searchParams.get('locate') === 'a'.repeat(40)) return Response.json({ found: false });
      if (url.searchParams.get('cursor') === 'second') {
        return Response.json({ rows: [commit('older'), commit('exact')], cursor: 'second' });
      }
      return Response.json({
        rows: otherCheckout ? [commit('other')] : [commit('newest'), commit('older')],
        nextCursor: otherCheckout ? null : 'second'
      });
    }
    if (url.pathname.endsWith('/files')) {
      return Response.json(url.searchParams.get('mode') === 'parents'
        ? { parents: [], subjects: {} }
        : { files, page: 0, pages: 1 });
    }
    if (url.pathname.endsWith('/action')) return Response.json({ localBranches: ['main', 'topic'] });
    return Response.json({});
  }));
}

async function openLog(id: string, ondiff = vi.fn(), onaction = vi.fn()) {
  router.checkout(id, 'history');
  checkoutStore.configure(id);
  return render(HistoryView, { onaction, ondiff });
}

const activeCommit = () => document.querySelector('.commit-row.selected')?.textContent;

afterEach(() => {
  cleanup();
  checkoutStore.dispose();
  preferences.drawerCollapsed = false;
  preferences.rowDensity = 'standard';
  history.replaceState(null, '', '/');
  window.dispatchEvent(new PopStateEvent('popstate'));
  vi.unstubAllGlobals();
});

it('keeps the file list aligned to Log density and exposes full paths while navigating', async () => {
  mockReads([{ path: 'packages/web/regional/index.ts' }, { path: 'packages/web/national/index.ts' }]);
  await openLog('inspector-density');
  const files = await screen.findByRole('region', { name: 'Changed files list' });
  const file = await screen.findByRole('button', {
    name: 'index.ts packages/web/national M',
    description: 'packages/web/national/index.ts',
  });
  expect(screen.getAllByText('index.ts')).toHaveLength(2);
  expect(file.textContent).toContain('packages/web/national');
  expect(file.title).toBe('packages/web/national/index.ts');
  file.focus();
  for (const [density, height] of [['compact', '22px'], ['relaxed', '32px'], ['standard', '26px']] as const) {
    preferences.rowDensity = density;
    await waitFor(() => expect(files.style.getPropertyValue('--row-height')).toBe(height));
    expect(screen.getByRole('grid').style.getPropertyValue('--row-height')).toBe(height);
    expect(document.activeElement).toBe(file);
  }
});

it('restores a checkout’s filtered page, exact commit, file, folder and scroll after switching away', async () => {
  mockReads();
  preferences.drawerCollapsed = true;
  const { unmount } = await openLog('remembered-log');
  const search = screen.getByRole('textbox', { name: 'Search history' }) as HTMLInputElement;
  await fireEvent.input(search, { target: { value: 'subject' } });
  await screen.findByRole('option', { name: 'topic' });
  await fireEvent.change(screen.getByRole('combobox', { name: 'Filter log by branch' }), { target: { value: 'topic' } });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(false));
  await fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await waitFor(() => expect(activeCommit()).toContain('older'));
  await fireEvent.click(screen.getByTitle('exact'));
  await waitFor(() => expect(activeCommit()).toContain('exact'));
  await fireEvent.click(screen.getByRole('button', { name: 'Filter by folder' }));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Folder path' }), { target: { value: 'src/' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: '.ts' } });
  const selectedFile = await screen.findByRole('button', { name: /two\.ts/ });
  selectedFile.focus();
  const list = document.querySelector<HTMLElement>('.history-table-pane')!;
  list.scrollTop = 84;
  list.scrollLeft = 22;
  await fireEvent.scroll(list);
  unmount();

  const other = await openLog('other-log');
  await waitFor(() => expect(activeCommit()).toContain('other'));
  expect((screen.getByRole('textbox', { name: 'Search history' }) as HTMLInputElement).value).toBe('');
  other.unmount();

  await openLog('remembered-log');
  await waitFor(() => expect(activeCommit()).toContain('exact'));
  expect(screen.getByText(/Page 2/)).toBeTruthy();
  expect((screen.getByRole('textbox', { name: 'Search history' }) as HTMLInputElement).value).toBe('subject');
  expect((screen.getByRole('combobox', { name: 'Filter log by branch' }) as HTMLSelectElement).value).toBe('topic');
  expect((screen.getByRole('textbox', { name: 'Folder path' }) as HTMLInputElement).value).toBe('src');
  expect((screen.getByRole('textbox', { name: 'Find changed files' }) as HTMLInputElement).value).toBe('.ts');
  expect((await screen.findByRole('button', { name: /two\.ts/ })).getAttribute('aria-current')).toBe('true');
  const restored = document.querySelector<HTMLElement>('.history-table-pane')!;
  expect([restored.scrollTop, restored.scrollLeft]).toEqual([84, 22]);
});

it('traverses commit and file selections without recording the restored selection again', async () => {
  mockReads();
  preferences.drawerCollapsed = true;
  await openLog('traversed-log');
  await waitFor(() => expect(activeCommit()).toContain('newest'));
  await fireEvent.click(screen.getByTitle('older'));
  const first = await screen.findByRole('button', { name: /one\.ts/ });
  first.focus();
  screen.getByRole('button', { name: /two\.ts/ }).focus();
  router.back();
  await waitFor(() => expect(screen.getByRole('button', { name: /one\.ts/ }).getAttribute('aria-current')).toBe('true'));
  router.back();
  await waitFor(() => expect(screen.getByRole('button', { name: /one\.ts/ }).getAttribute('aria-current')).toBe('false'));
  router.back();
  await waitFor(() => expect(activeCommit()).toContain('newest'));
  router.forward();
  await waitFor(() => expect(activeCommit()).toContain('older'));
  router.forward();
  await waitFor(() => expect(screen.getByRole('button', { name: /one\.ts/ }).getAttribute('aria-current')).toBe('true'));
  router.forward();
  await waitFor(() => expect(screen.getByRole('button', { name: /two\.ts/ }).getAttribute('aria-current')).toBe('true'));
  expect(router.canForward).toBe(false);
});

it('continues from the chosen file through row navigation, file search and Back', async () => {
  mockReads();
  await openLog('file-focus');
  const row = await screen.findByRole('row', { name: /newest/ });
  const two = await screen.findByRole('button', { name: /two\.ts/ });
  const one = screen.getByRole('button', { name: /one\.ts/ });
  row.focus();
  await fireEvent.keyDown(row, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(one);
  await fireEvent.keyDown(one, { key: 'End' });
  expect(document.activeElement).toBe(two);
  await fireEvent.keyDown(two, { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(row);
  await fireEvent.keyDown(row, { key: 'Enter' });
  expect(document.activeElement).toBe(two);
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  search.focus();
  await fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(two);
  router.back();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /one\.ts/ })));
});

it('crosses page edges by arrow, refreshes the same page and returns to the previous edge', async () => {
  mockReads();
  await openLog('log-page-edges');
  const row = await screen.findByRole('row', { name: /newest/ });
  row.focus();
  await fireEvent.keyDown(row, { key: 'End' });
  await fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  await screen.findByTitle('exact');
  expect(checkoutStore.historyPage).toBe(2);
  expect(document.activeElement).toBe(screen.getByRole('row', { name: /older/ }));
  await fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  await fireEvent.click(screen.getByRole('button', { name: 'Refresh history' }));
  await waitFor(() => expect(checkoutStore.historyLoading).toBe(false));
  expect(checkoutStore.historyPage).toBe(2);
  expect(activeCommit()).toContain('exact');
  await fireEvent.keyDown(document.activeElement!, { key: 'Home' });
  await fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
  await screen.findByTitle('newest');
  expect(checkoutStore.historyPage).toBe(1);
  expect(document.activeElement).toBe(screen.getByRole('row', { name: /older/ }));
});

it('keeps the inspector on a missed lookup, then focuses the exact commit on success', async () => {
  mockReads();
  await openLog('log-locate');
  const two = await screen.findByRole('button', { name: /two\.ts/ });
  two.focus();
  await fireEvent.click(screen.getByRole('button', { name: 'Locate commit' }));
  const input = screen.getByRole('textbox', { name: 'Full commit ID' });
  expect(document.activeElement).toBe(input);
  await fireEvent.input(input, { target: { value: 'a'.repeat(40) } });
  await fireEvent.click(screen.getByRole('button', { name: 'Find commit' }));
  await screen.findByText('Commit not found in this history.');
  expect(activeCommit()).toContain('newest');
  expect(two.getAttribute('aria-current')).toBe('true');
  await fireEvent.input(input, { target: { value: 'older' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Find commit' }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('row', { name: /older/ })));
  expect(screen.queryByRole('textbox', { name: 'Full commit ID' })).toBeNull();
});

it('returns from a filter draft to its opener without changing the applied scope or selected commit', async () => {
  mockReads();
  await openLog('log-filter-draft');
  await screen.findByRole('row', { name: /newest/ });
  const toggle = screen.getByRole('button', { name: 'Toggle history filters', expanded: false });
  const author = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Author' });
  await fireEvent.click(toggle);
  expect(document.activeElement).toBe(author());
  await fireEvent.input(author(), { target: { value: 'Maya' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('row', { name: /newest/ })));
  await fireEvent.click(screen.getByRole('row', { name: /older/ }));
  await screen.findByRole('button', { name: /two\.ts/ });
  const historyReads = () => vi.mocked(fetch).mock.calls
    .filter(([url]) => new URL(String(url), window.location.href).pathname.endsWith('/history')).length;
  const before = historyReads();
  expect(before).toBeGreaterThan(0);
  for (const cancel of ['Escape', 'Cancel']) {
    await fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(author().value).toBe('Maya');
    await fireEvent.input(author(), { target: { value: 'Leo' } });
    if (cancel === 'Escape') await fireEvent.keyDown(author(), { key: 'Escape' });
    else await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: 'Remove Author · Maya' })).toBeTruthy();
    expect(activeCommit()).toContain('older');
    expect(historyReads()).toBe(before);
  }
});

it('narrows the Log by author and exact file path, shows each active filter and clears a dead end', async () => {
  mockReads();
  await openLog('log-scope');
  await fireEvent.contextMenu(await screen.findByRole('row', { name: /older/ }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'More history actions' }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Filter by author · Author' }));
  await screen.findByRole('button', { name: 'Remove Author · Author' });
  await fireEvent.contextMenu(await screen.findByRole('button', { name: /two\.ts/ }));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Filter log by this path' }));
  await screen.findByRole('button', { name: 'Remove Path · src/two.ts' });
  const requests = () => vi.mocked(fetch).mock.calls
    .map(([path]) => new URL(String(path), window.location.href)).filter(url => url.pathname.endsWith('/history'));
  expect(requests().at(-1)?.searchParams.get('author')).toBe('Author');
  expect(requests().at(-1)?.searchParams.get('path')).toBe('src/two.ts');
  await fireEvent.click(screen.getByRole('button', { name: 'Remove Author · Author' }));
  expect(requests().at(-1)?.searchParams.get('author')).toBeFalsy();
  expect(requests().at(-1)?.searchParams.get('path')).toBe('src/two.ts');
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Search history' });
  await fireEvent.input(input, { target: { value: 'missing' } });
  await fireEvent.click(await screen.findByRole('button', { name: 'Clear all filters' }));
  expect(input.value).toBe('');
  expect(requests().at(-1)?.searchParams.get('path')).toBeFalsy();
  expect(screen.queryByRole('group', { name: 'Applied history filters' })).toBeNull();
  await screen.findByTitle('newest');
});

it('resumes a pinned comparison with its base and labels, and exports the targeted commit', async () => {
  mockReads();
  const id = 'log-pinned';
  const entry: CommitDiffEntry = { id: 'older', file: 'src/two.ts', base: 'newest', labels: ['main', 'topic'] };
  openDiffTab(id, entry, true);
  hideDiffTabs(id);
  const ondiff = vi.fn(), onaction = vi.fn();
  await openLog(id, ondiff, onaction);
  await fireEvent.click(await screen.findByRole('button', { name: 'Reopen pinned diffs' }));
  expect(ondiff).toHaveBeenCalledWith(entry, 'resume');
  await fireEvent.contextMenu(await screen.findByTitle('older'));
  await fireEvent.click(screen.getByRole('menuitem', { name: 'More history actions' }));
  await fireEvent.click(await screen.findByText('Export commit patch (first parent)…'));
  expect(onaction).toHaveBeenCalledWith('export-commit:older');
});

it('reviews the exact checked commits across pages independently of the active preview', async () => {
  mockReads();
  preferences.drawerCollapsed = true;
  const action = vi.fn();
  await openLog('series', vi.fn(), action);
  const latest = await screen.findByRole('row', { name: /^newest/ });
  await fireEvent.click(screen.getByRole('button', { name: 'Select commits' }));
  await fireEvent.keyDown(latest, { key: ' ' });
  await fireEvent.keyDown(latest, { key: 'ArrowDown' });
  expect(activeCommit()).toContain('older');
  expect(screen.getByRole('checkbox', { name: /Select newest/ })).toHaveProperty('checked', true);
  await fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await fireEvent.click(await screen.findByRole('checkbox', { name: /Select exact/ }));
  expect(screen.getByText('2 selected · includes 1 hidden')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Batch actions' }));
  expect(action).toHaveBeenCalledWith('batch:newest,exact');
  await fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
  expect(screen.queryByRole('checkbox', { name: /Select exact/ })).toBeNull();
});

it('guides a new checkout to Local Changes without suggesting a missing commit', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.includes('/status')) return Response.json({ head: '', branch: 'main', currentRef: 'refs/heads/main', changedCount: 0 });
    if (path.includes('/history')) return Response.json({ rows: [] });
    if (path.includes('/action')) return Response.json({ localBranches: [] });
    return Response.json({});
  }));
  preferences.drawerCollapsed = true;
  await openLog('fresh');
  const open = await screen.findByRole('button', { name: 'Open Local Changes' });
  expect(screen.getByText(/No commits yet on main/)).toBeTruthy();
  expect(screen.queryByText('Select a commit to inspect it.')).toBeNull();
  await fireEvent.click(open);
  expect(router.route).toMatchObject({ checkoutId: 'fresh', initialView: 'changes' });
});

it('selects whole pages and trims hidden commits without changing the active preview', async () => {
  mockReads();
  const action = vi.fn();
  await openLog('selection-scope', vi.fn(), action);
  const latest = await screen.findByRole('row', { name: /^newest/ });
  await fireEvent.keyDown(latest, { key: 'a', ctrlKey: true });
  expect(screen.getByText('2 selected')).toBeTruthy();
  expect(activeCommit()).toContain('newest');
  await fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText('2 selected · includes 1 hidden');
  await fireEvent.click(screen.getByRole('button', { name: 'Select page' }));
  expect(screen.getByText('3 selected · includes 1 hidden')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Deselect hidden' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Batch actions' }));
  expect(action).toHaveBeenLastCalledWith('batch:older,exact');
});

it('adds a contiguous commit range and rejects an oversized extension without checking a partial target', async () => {
  const rows = Array.from({ length: 52 }, (_, index) => commit('row-' + index));
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.includes('/history')) return Response.json({ rows });
    if (path.includes('/files')) return Response.json({ files: [], parents: [] });
    return Response.json({});
  }));
  const action = vi.fn();
  await openLog('selection-range', vi.fn(), action);
  await screen.findByTitle('row-1');
  const row = (index: number) => screen.getByTitle('row-' + index).closest('.commit-row')!;
  await fireEvent.keyDown(row(1), { key: ' ', metaKey: true });
  await fireEvent.click(row(3), { shiftKey: true });
  await fireEvent.keyDown(row(4), { key: 'Enter', shiftKey: true });
  expect(screen.getByText('4 selected')).toBeTruthy();
  await fireEvent.keyDown(row(51), { key: 'Enter', shiftKey: true });
  expect(screen.getByText(/Up to 50 commits/)).toBeTruthy();
  expect(document.querySelectorAll('.commit-row input:checked')).toHaveLength(4);
  await fireEvent.click(screen.getByRole('button', { name: 'Batch actions' }));
  expect(action).toHaveBeenLastCalledWith('batch:row-1,row-2,row-3,row-4');
});

it('offers the inspected branch even with the sidebar hidden', async () => {
  mockReads();
  preferences.drawerCollapsed = true;
  const onaction = vi.fn();
  await openLog('inspector-branch', vi.fn(), onaction);
  const actions = await screen.findByRole('button', { name: 'Commit actions' });
  checkoutStore.action = { branches: [
    { name: 'topic', branch: 'topic', ref: 'refs/heads/topic', kind: 'local', oid: 'newest' },
  ] };
  await fireEvent.click(actions);
  expect(screen.getByRole('menu', { name: 'newest' })).toBeTruthy();
  await fireEvent.click(screen.getByText('Branch actions'));
  await fireEvent.click(screen.getByText('Set upstream…'));
  expect(onaction).toHaveBeenCalledWith('remote-settings:refs/heads/topic');
});
