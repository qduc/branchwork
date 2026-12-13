import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { getDiffTabs, hideDiffTabs, lastPinnedDiffTab, openDiffTab, restoreDiffLocation, type CommitDiffEntry } from '../../stores/diffTabs.svelte';
import { preferences } from '../../stores/preferences.svelte';
import CommitDiffOverlay from './CommitDiffOverlay.svelte';

const first = { id: '111111111', file: 'src/first.ts' };
const second = { id: '222222222', file: 'src/second.ts', parent: '444444444', oldPath: 'old.ts' };
const third = { id: '333333333', file: 'src/third.ts' };

function activeDiff(checkoutId: string): CommitDiffEntry | null {
  return (preferences.checkoutState[checkoutId] as { diffOverlay: CommitDiffEntry | null }).diffOverlay;
}

function openEditor(checkoutId: string, onlocationchange = vi.fn()) {
  const fallback = activeDiff(checkoutId)!;
  const close = vi.fn(() => hideDiffTabs(checkoutId));
  render(CommitDiffOverlay, {
    checkoutId,
    get commitId() { return (activeDiff(checkoutId) ?? fallback).id; },
    get file() { return (activeDiff(checkoutId) ?? fallback).file; },
    get parent() { return (activeDiff(checkoutId) ?? fallback).parent; },
    get oldPath() { return (activeDiff(checkoutId) ?? fallback).oldPath; },
    onclose: close,
    oninspect: vi.fn(),
    onlocationchange,
  });
  return close;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps one preview, restores pinned tabs per checkout, and preserves legacy active diffs', () => {
  const checkout = 'legacy-diff';
  preferences.rememberCheckout(checkout, { diffOverlay: first, logSelection: 'saved-log-selection' });
  expect(getDiffTabs(checkout).map(tab => [tab.entry, tab.pinned])).toEqual([[first, false]]);

  openDiffTab(checkout, first, true);
  openDiffTab(checkout, second);
  openDiffTab(checkout, third);
  openDiffTab('other-diff', second, true);
  expect(getDiffTabs(checkout).map(tab => tab.entry)).toEqual([first, third]);
  expect(activeDiff(checkout)).toEqual(third);

  hideDiffTabs(checkout);
  expect(activeDiff(checkout)).toBeNull();
  expect(lastPinnedDiffTab(checkout)).toEqual(first);
  expect(lastPinnedDiffTab('other-diff')).toEqual(second);
  expect(getDiffTabs(checkout).map(tab => tab.entry)).toEqual([first]);
  const saved = JSON.parse(sessionStorage.getItem('branchwork.checkout-state')!);
  expect(saved[checkout]).toMatchObject({
    diffOverlay: null,
    diffTabs: { pinned: [first], preview: null },
    logSelection: 'saved-log-selection',
  });
});

it('pins from the editor, switches by keyboard, and closes the targeted tab', async () => {
  const checkout = 'diff-controls';
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname.endsWith('/files')) return Response.json({ parents: [] });
    return new Response('');
  }));
  openDiffTab(checkout, first, true);
  openDiffTab(checkout, second);
  const close = openEditor(checkout);

  const firstTab = screen.getByRole('tab', { name: 'src/first.ts at 1111111' });
  const preview = screen.getByRole('tab', { name: 'src/second.ts at 2222222 against 4444444, preview' });
  expect(preview.getAttribute('aria-selected')).toBe('true');
  await fireEvent.click(screen.getByRole('button', { name: 'Pin diff tab' }));
  expect(preview.getAttribute('aria-label')).toBe('src/second.ts at 2222222 against 4444444');
  expect(lastPinnedDiffTab(checkout)).toEqual(second);
  expect(document.activeElement).toBe(preview);

  await fireEvent.keyDown(preview, { key: 'ArrowLeft' });
  expect(activeDiff(checkout)).toEqual(first);
  expect(firstTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(firstTab);

  await fireEvent(preview, new MouseEvent('auxclick', { button: 1, bubbles: true }));
  expect(getDiffTabs(checkout).map(tab => tab.entry)).toEqual([first]);
  expect(activeDiff(checkout)).toEqual(first);
  await fireEvent.keyDown(firstTab, { key: 'Delete' });
  expect(close).toHaveBeenCalledOnce();
  expect(lastPinnedDiffTab(checkout)).toBeNull();
});

it('pins by shortcut and ignores a stale response after changing tabs', async () => {
  const checkout = 'diff-response';
  let finishFirst!: (response: Response) => void;
  const firstResponse = new Promise<Response>(resolve => { finishFirst = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname.endsWith('/files')) return Response.json({ parents: [] });
    if (url.searchParams.get('id') === first.id) return firstResponse;
    return new Response('@@ -1 +1 @@\n-original\n+second diff\n');
  }));
  openDiffTab(checkout, second, true);
  openDiffTab(checkout, first);
  openEditor(checkout);

  const closeDiff = screen.getByRole('button', { name: 'Close diff' });
  await fireEvent.keyDown(closeDiff, { key: 'Enter', ctrlKey: true });
  expect(lastPinnedDiffTab(checkout)).toEqual(first);
  await fireEvent.click(screen.getByRole('tab', { name: 'src/second.ts at 2222222 against 4444444' }));
  await waitFor(() => expect(screen.getAllByText('second diff').length).toBeGreaterThan(0));
  finishFirst(new Response('@@ -1 +1 @@\n-original\n+stale first diff\n'));
  await firstResponse;
  expect(screen.queryByText('stale first diff')).toBeNull();
});

it('reviews a paginated merge comparison and restores the file in its tab', async () => {
  const checkout = 'diff-file-review';
  const renamed = { path: 'renamed.ts', oldPath: 'original.ts' };
  const fetcher = vi.fn(async (path: string) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname.endsWith('/files')) {
      if (url.searchParams.has('mode')) return Response.json({ parents: [] });
      const page = Number(url.searchParams.get('filePage'));
      return Response.json({ files: page === 0 ? [{ path: second.file }] : [renamed], total: 2, page, pages: 2 });
    }
    return new Response('@@ -1 +1 @@\n-old line\n+new line\n');
  });
  vi.stubGlobal('fetch', fetcher);
  openDiffTab(checkout, first, true);
  openDiffTab(checkout, second, true);
  const onlocationchange = vi.fn();
  openEditor(checkout, onlocationchange);

  await fireEvent.click(screen.getByRole('button', { name: 'Show changed files' }));
  await screen.findByRole('button', { name: renamed.path });
  await fireEvent.keyDown(screen.getByRole('region', { name: 'Diff content' }), { key: 'F8' });
  await waitFor(() => expect(fetcher.mock.calls.some(([path]) => {
    const url = new URL(path, window.location.origin);
    return url.pathname.endsWith('/diff') && url.searchParams.get('file') === renamed.path &&
      url.searchParams.get('oldPath') === renamed.oldPath && url.searchParams.get('parent') === second.parent;
  })).toBe(true));
  expect(fetcher.mock.calls.filter(([path]) => path.includes('filePage=')).map(([path]) => new URL(path, window.location.origin).searchParams.get('parent')))
    .toEqual([second.parent, second.parent]);
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Mark reviewed' }).disabled).toBe(false));
  await fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));
  expect(screen.getByText('1 of 2 reviewed')).toBeTruthy();
  expect(onlocationchange).toHaveBeenLastCalledWith(second, renamed);

  await fireEvent.keyDown(screen.getByRole('region', { name: 'Diff content' }), { key: 'F8', shiftKey: true });
  expect(onlocationchange).toHaveBeenLastCalledWith(second, { path: second.file, oldPath: undefined });
  const navigationCount = onlocationchange.mock.calls.length;
  restoreDiffLocation(checkout, second, renamed);
  await screen.findByRole('tab', { name: 'renamed.ts at 2222222 against 4444444' });
  expect(onlocationchange).toHaveBeenCalledTimes(navigationCount);

  await fireEvent.click(screen.getByRole('tab', { name: 'src/first.ts at 1111111' }));
  await fireEvent.click(screen.getByRole('tab', { name: 'renamed.ts at 2222222 against 4444444' }));
  await screen.findByRole('button', { name: 'Mark unreviewed' });
  expect(screen.getByText('1 of 2 reviewed')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Hide changed files' }));
  expect(screen.queryByRole('complementary', { name: 'Changed files' })).toBeNull();
  await fireEvent.keyDown(screen.getByRole('region', { name: 'Diff content' }), { key: 'F8', shiftKey: true });
  expect(screen.getByRole('tab', { name: 'src/second.ts at 2222222 against 4444444' })).toBeTruthy();
  expect(screen.queryByRole('complementary', { name: 'Changed files' })).toBeNull();
});

it('closes tabs relative to a background tab using its keyboard context menu', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path.includes('/files') ? Response.json({ parents: [] }) : new Response('')));
  const checkout = 'diff-tab-menu';
  openDiffTab(checkout, first, true);
  openDiffTab(checkout, second, true);
  openDiffTab(checkout, third);
  openEditor(checkout);

  const background = screen.getByRole('tab', { name: 'src/first.ts at 1111111' });
  await fireEvent.keyDown(background, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Close tabs to the right' }));
  expect(getDiffTabs(checkout).map(tab => tab.entry)).toEqual([first]);
  expect(background.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(background);
});

it('opens a comparison tab with its file list, labelled sides and requests against the chosen base', async () => {
  const checkout = 'comparison-tab';
  const comparison: CommitDiffEntry = { id: 'c'.repeat(40), base: 'b'.repeat(40), file: 'src/first.ts', labels: ['main', 'origin/topic'] };
  const request = vi.fn(async (path: string) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname.endsWith('/files')) return Response.json({ files: [{ path: 'src/first.ts', status: 'M' }, { path: 'src/second.ts', status: 'A' }], pages: 1 });
    return new Response('diff --git a/src/first.ts b/src/first.ts\n@@ -1 +1 @@\n-old\n+new\n');
  });
  vi.stubGlobal('fetch', request);
  openDiffTab(checkout, comparison);
  render(CommitDiffOverlay, {
    checkoutId: checkout, commitId: comparison.id, file: comparison.file, base: comparison.base, labels: comparison.labels,
    onclose: vi.fn(), oninspect: vi.fn(),
  });

  expect(screen.getByRole('tab', { name: 'src/first.ts · main → origin/topic, preview' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: /src\/second\.ts/ }), 'A comparison opens with its changed files listed').toBeTruthy();
  await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('/diff'))).toBe(true));
  for (const [path] of request.mock.calls) {
    const url = new URL(String(path), window.location.origin);
    if (url.pathname.endsWith('/files') || url.pathname.endsWith('/diff')) expect(url.searchParams.get('base')).toBe(comparison.base);
  }
  expect(screen.getByText('main')).toBeTruthy();
  expect(screen.getByText('origin/topic')).toBeTruthy();
});

it('opens tools as tabs beside diffs, keeps their state when switching, and closes back to the diff', async () => {
  const checkout = 'tool-tabs';
  const { toolTabs } = await import('../../stores/toolTabs.svelte');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('op=tree')
    ? Response.json({ revision: 'a'.repeat(40), nextCursor: null,
      entries: url.includes('path=src') ? [{ path: 'src/inner.ts', kind: 'blob' }] : [{ path: 'src', kind: 'tree' }] })
    : new Response('diff --git a/src/first.ts b/src/first.ts\n@@ -1 +1 @@\n-a\n+b\n')));
  preferences.rememberCheckout(checkout, {});
  openDiffTab(checkout, first, true);
  toolTabs.open(checkout, { kind: 'tree', ref: 'main' });
  const onclose = vi.fn();
  render(CommitDiffOverlay, {
    checkoutId: checkout, commitId: first.id, file: first.file,
    get tool() { return toolTabs.active(checkout); },
    onclose, oninspect: vi.fn(),
  });

  const treeTab = screen.getByRole('tab', { name: 'Files at main' });
  expect(treeTab.getAttribute('aria-selected')).toBe('true');
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  expect(document.querySelector('[role=dialog]'), 'The tree is a tab, not a dialog').toBeNull();
  await fireEvent.click(await screen.findByRole('button', { name: 'src/' }));
  await screen.findByRole('button', { name: 'src/inner.ts' });

  await fireEvent.click(screen.getByRole('tab', { name: /first\.ts/ }));
  expect(toolTabs.active(checkout)).toBeNull();
  await fireEvent.click(screen.getByRole('tab', { name: 'Files at main' }));
  expect(screen.getByRole('button', { name: 'src/inner.ts' }), 'The tree kept its folder while hidden').toBeTruthy();

  await fireEvent.click(screen.getByRole('button', { name: 'Close Files at main' }));
  expect(toolTabs.tabs(checkout)).toHaveLength(0);
  expect(onclose, 'Closing a tool tab returns to the open diff').not.toHaveBeenCalled();
});

it('closes the editor when the last tool tab closes and no diff is open', async () => {
  const checkout = 'tool-only';
  const { toolTabs } = await import('../../stores/toolTabs.svelte');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stashes: [] })));
  toolTabs.open(checkout, { kind: 'stash' });
  const onclose = vi.fn();
  render(CommitDiffOverlay, { checkoutId: checkout, get tool() { return toolTabs.active(checkout); }, onclose, oninspect: vi.fn() });
  await fireEvent.click(screen.getByRole('button', { name: 'Close Stashes' }));
  expect(onclose).toHaveBeenCalled();
});
