import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../../stores/checkout.svelte';
import { preferences } from '../../stores/preferences.svelte';
import LocalChangesView from './LocalChangesView.svelte';

function openChanges(checkout: string, conflicts: string[] = []) {
  let unstaged = ['src/app.ts', 'docs/setup.md', 'README.md'];
  let staged = ['docs/setup.md'];
  let untracked = ['scratch.md'];
  let tree = 0;
  const request = vi.fn(async (path: string, init?: RequestInit) => {
    const url = new URL(path, window.location.origin);
    switch (url.pathname.split('/').at(-1)) {
      case 'status':
        return Response.json({
          repo: 'Staging example', branch: 'main', stagedCount: staged.length,
          tree: `index-${tree}`, head: 'old-tip', currentRef: 'refs/heads/main', unstaged, staged, untracked,
        });
      case 'action': return Response.json({ conflicts });
      case 'branches': return Response.json(['main']);
      case 'patch': {
        const file = url.searchParams.get('file');
        return Response.json({
          text: `diff --git a/${file} b/${file}\nindex 1234..5678 100644\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-original\n+edited\n`,
          token: `${url.searchParams.get('area')}:${file}`,
        });
      }
      case 'index': {
        const op = url.searchParams.get('op');
        const paths = op?.endsWith('-batch')
          ? String(init?.body).split('\0') : [url.searchParams.get('file')!];
        if (op?.startsWith('unstage')) {
          staged = staged.filter(file => !paths.includes(file));
          unstaged = [...new Set([...unstaged, ...paths])];
        } else {
          staged = [...new Set([...staged, ...paths])];
          unstaged = unstaged.filter(file => !paths.includes(file));
          untracked = untracked.filter(file => !paths.includes(file));
        }
        return Response.json({ ok: true, tree: `index-${++tree}` });
      }
      case 'discard-unstaged': return Response.json({
        token: 'review', files: [{ path: url.searchParams.get('file'), restoreFrom: 'staged', status: 'M' }],
      });
      case 'commit':
        staged = [];
        return Response.json({ id: 'new-tip', currentRef: 'refs/heads/main' });
      case 'history': return Response.json({ rows: [] });
      default: return Response.json(null);
    }
  });
  vi.stubGlobal('fetch', request);
  const onaction = vi.fn();
  checkoutStore.configure(checkout);
  render(LocalChangesView, { onaction });
  return { onaction, request, changeIndexExternally: () => tree++ };
}

afterEach(() => {
  cleanup();
  checkoutStore.dispose();
  vi.unstubAllGlobals();
  localStorage.removeItem('branchwork.after-staging');
});

it('previews the first file and follows arrow navigation in the visible file list', async () => {
  const { onaction } = openChanges('arrow-navigation', ['conflict.ts']);
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));

  const first = screen.getByRole('button', { name: 'src/app.ts' });
  const conflict = screen.getByRole('button', { name: 'Resolve conflict in conflict.ts' });
  expect(document.activeElement).not.toBe(first);
  first.focus();
  await fireEvent.keyDown(first, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(conflict);
  expect(onaction).not.toHaveBeenCalled();

  await fireEvent.keyDown(conflict, { key: 'End' });
  const untracked = screen.getByRole('button', { name: 'scratch.md' });
  await fireEvent.keyDown(untracked, { key: 'ArrowUp' });
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:docs/setup.md'));
  expect(document.activeElement?.getAttribute('aria-current')).toBe('true');

  await fireEvent.click(screen.getByRole('button', { name: 'Staged 1' }));
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  await fireEvent.input(search, { target: { value: 'docs' } });
  await fireEvent.keyDown(search, { key: 'ArrowDown' });
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:docs/setup.md'));
  expect(document.activeElement?.getAttribute('aria-current')).toBe('true');
});

it('targets the file under the pointer or its visible checked selection, and keeps focus after staging', async () => {
  const { request } = openChanges('file-menu');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.click(screen.getByRole('button', { name: 'Select files' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Select unstaged src/app.ts' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Select unstaged docs/setup.md' }));

  const outside = screen.getByRole('button', { name: 'README.md' });
  await fireEvent.contextMenu(outside);
  const single = screen.getByRole('menu', { name: 'Actions for README.md · Unstaged' });
  expect(within(single).getByRole('menuitem', { name: 'Stage file' })).toBeTruthy();
  await fireEvent.keyDown(within(single).getByRole('menuitem', { name: 'Show diff' }), { key: 'Escape' });
  expect(document.activeElement).toBe(outside);
  expect(checkoutStore.selectedFile).toBe('src/app.ts');

  const selected = screen.getByRole('button', { name: 'src/app.ts' });
  selected.focus();
  await fireEvent.keyDown(selected, { key: 'F10', shiftKey: true });
  const batch = screen.getByRole('menu', { name: 'Actions for 2 selected unstaged files' });
  await fireEvent.click(within(batch).getByRole('menuitem', { name: 'Stage 2 selected files' }));

  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:src/app.ts'));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'src/app.ts' })));
  const writes = request.mock.calls.filter(([url]) => url.includes('op=stage-batch'));
  expect(writes).toHaveLength(1);
  expect(writes[0][1]?.body).toBe('src/app.ts\0docs/setup.md');
});

it('reviews discard only for the targeted file and makes no write when canceled', async () => {
  const { request } = openChanges('discard-menu');
  const row = await screen.findByRole('button', { name: 'README.md' });
  await fireEvent.contextMenu(row);
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Discard unstaged changes…' }));
  const review = screen.getByRole('dialog', { name: 'Discard local changes' });
  const files = within(review).getAllByRole('checkbox');
  expect(files.map(file => (file as HTMLInputElement).value)).toEqual(['README.md']);
  await fireEvent.click(within(review).getByRole('button', { name: 'Cancel' }));
  const requests = request.mock.calls.filter(([url]) => url.includes('/discard-unstaged?'));
  expect(requests).toHaveLength(1);
  expect(requests[0][0]).toContain('file=README.md');
  expect(requests[0][1]?.method ?? 'GET').toBe('GET');
});

it('opens Push review from the commit result', async () => {
  const { onaction } = openChanges('commit-next-action');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Save work' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  const push = await screen.findByRole('button', { name: 'Push…' });
  await waitFor(() => expect((push as HTMLButtonElement).disabled).toBe(false));
  await fireEvent.click(push);
  expect(onaction).toHaveBeenCalledWith('network:push');
});

it('restores a previously selected staging area on entry', async () => {
  preferences.rememberCheckout('saved-selection', { diff: { file: 'docs/setup.md', area: 'staged' } });
  openChanges('saved-selection');

  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:docs/setup.md'));
  expect(checkoutStore.selectedFile).toBe('docs/setup.md');
});

it('scopes filter discard to shown tracked unstaged rows and suppresses a hidden selection’s actions', async () => {
  const { onaction, request } = openChanges('filter-discard');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Discard hunk' })).toBeTruthy());
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  await fireEvent.input(search, { target: { value: 'scratch' } });
  expect((screen.getByRole('button', { name: 'Discard…' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Discard hunk' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Stage hunk' })).toBeNull();

  await fireEvent.input(search, { target: { value: 'README' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Discard…' }));
  const review = screen.getByRole('dialog', { name: 'Discard local changes' });
  expect(within(review).getAllByRole('checkbox').map(file => (file as HTMLInputElement).value)).toEqual(['README.md']);
  expect(onaction).not.toHaveBeenCalledWith('discard');
  expect(request.mock.calls.filter(([url]) => url.includes('/discard-unstaged?')).map(([url]) => new URL(url, location.origin).searchParams.get('file'))).toEqual(['README.md']);
});

it('reviews staged and partial files and restores the previous filter on Show all', async () => {
  openChanges('partial-review');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  await fireEvent.input(search, { target: { value: 'src' } });
  window.dispatchEvent(new CustomEvent('branchwork:review-staged'));
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:docs/setup.md'));
  await fireEvent.click(screen.getByRole('button', { name: 'Review partially staged' }));
  expect(screen.getByText('Partially staged files')).toBeTruthy();
  expect(screen.getByText('Partially staged. Also has unstaged changes.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'src/app.ts' })).toBeNull();
  expect((screen.getByRole('button', { name: 'Discard…' }) as HTMLButtonElement).disabled).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect((search as HTMLInputElement).value).toBe('src');
  expect(screen.queryByRole('button', { name: 'Unstage hunk' })).toBeNull();
});

it('stages with Space, advances the preview by preference, and offers checked undo', async () => {
  const { request, changeIndexExternally } = openChanges('space-stage');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.change(screen.getByRole('combobox', { name: 'After staging files' }), { target: { value: 'next' } });
  const first = screen.getByRole('button', { name: 'src/app.ts' });
  await fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find changed files' }), { key: ' ' });
  await fireEvent.keyDown(screen.getByRole('textbox', { name: 'Commit message' }), { key: ' ' });
  first.focus();
  await fireEvent.keyDown(first, { key: ' ', repeat: true });
  await fireEvent.keyDown(first, { key: ' ', metaKey: true });
  await fireEvent.keyDown(first, { key: ' ', ctrlKey: true });
  expect(request.mock.calls.some(([url]) => url.includes('/index?'))).toBe(false);
  await fireEvent.keyDown(first, { key: ' ' });
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:docs/setup.md'));
  await waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('region', { name: 'Unstaged' })).getByRole('button', { name: 'docs/setup.md' })));
  await fireEvent.click(screen.getByRole('button', { name: 'Undo staging' }));
  await waitFor(() => expect(checkoutStore.status?.staged).toEqual(['docs/setup.md']));
  expect(checkoutStore.status?.unstaged).toContain('src/app.ts');
  expect(screen.queryByRole('button', { name: 'Undo staging' })).toBeNull();

  const stage = screen.getByRole('button', { name: 'Stage src/app.ts' }) as HTMLButtonElement;
  await waitFor(() => expect(stage.disabled).toBe(false));
  await fireEvent.click(stage);
  await screen.findByRole('button', { name: 'Undo staging' });
  const filter = screen.getByRole('textbox', { name: 'Find changed files' });
  await fireEvent.input(filter, { target: { value: 'docs' } });
  expect(screen.queryByRole('button', { name: 'Undo staging' })).toBeNull();
  await fireEvent.input(filter, { target: { value: '' } });
  await screen.findByRole('button', { name: 'Undo staging' });
  changeIndexExternally();
  await checkoutStore.refresh();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo staging' })).toBeNull());
});

it('drags between staging groups and keeps the previous diff read-only when requested', async () => {
  const { request } = openChanges('drag-stage');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.change(screen.getByRole('combobox', { name: 'After staging files' }), { target: { value: 'keep' } });
  expect(localStorage.getItem('branchwork.after-staging')).toBe('keep');
  const transfer = { effectAllowed: '', dropEffect: '', setData: vi.fn() };
  const row = screen.getByRole('button', { name: 'src/app.ts' });
  await fireEvent.dragStart(row, { dataTransfer: transfer });
  const staged = screen.getByRole('region', { name: 'Staged' });
  await fireEvent.dragOver(staged, { dataTransfer: transfer });
  expect(transfer.dropEffect).toBe('move');
  await fireEvent.drop(staged, { dataTransfer: transfer });
  await screen.findByText('Previous unstaged diff');
  expect(within(staged).getByRole('button', { name: 'src/app.ts' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Unstage hunk' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Discard hunk' })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Show current diff' }));
  expect(screen.getByRole('button', { name: 'Unstage hunk' })).toBeTruthy();
  expect(request.mock.calls.filter(([url]) => url.includes('op=stage-file'))).toHaveLength(1);
  await fireEvent.keyDown(within(staged).getByRole('button', { name: 'src/app.ts' }), { key: ' ' });
  await waitFor(() => expect(checkoutStore.status?.unstaged).toContain('src/app.ts'));
  expect(request.mock.calls.filter(([url]) => url.includes('op=unstage-file'))).toHaveLength(1);
});

it('maximizes a file diff in place by double-click or keyboard and returns focus on restore', async () => {
  const { request } = openChanges('expand-diff');
  const row = await screen.findByRole('button', { name: 'README.md' });
  const draft = screen.getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement;
  await fireEvent.input(draft, { target: { value: 'Keep this draft' } });
  row.focus();
  await fireEvent.dblClick(row);
  const expanded = screen.getByRole('region', { name: 'Maximized diff' });
  expect(screen.queryByRole('dialog'), 'Maximizing is not a dialog').toBeNull();
  await waitFor(() => expect(within(expanded).getByText('README.md')).toBeTruthy());
  const restore = within(expanded).getByRole('button', { name: 'Restore diff' });
  await waitFor(() => expect(document.activeElement).toBe(restore));
  await fireEvent.keyDown(restore, { key: ' ' });
  expect(request.mock.calls.some(([url]) => url.includes('/index?'))).toBe(false);
  await fireEvent.keyDown(restore, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: 'Maximized diff' })).toBeNull();
  expect(document.activeElement).toBe(row);
  expect((screen.getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement).value, 'The draft survives maximizing').toBe('Keep this draft');
  await fireEvent.keyDown(row, { key: 'F4' });
  expect(screen.getByRole('region', { name: 'Maximized diff' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Restore diff' }));
  expect(screen.queryByRole('region', { name: 'Maximized diff' })).toBeNull();
});

it('restores the checkout’s filter and draft cursor after the changes view is reopened', async () => {
  openChanges('session-one');
  const search = await screen.findByRole('textbox', { name: 'Find changed files' });
  await fireEvent.input(search, { target: { value: 'src' } });
  const draft = screen.getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement;
  await fireEvent.input(draft, { target: { value: 'Keep this draft' } });
  draft.setSelectionRange(5, 9);
  await fireEvent.select(draft);
  checkoutStore.configure('session-two');
  await waitFor(() => expect((screen.getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement).value).toBe(''));
  cleanup();
  openChanges('session-one');
  expect((screen.getByRole('textbox', { name: 'Find changed files' }) as HTMLInputElement).value).toBe('src');
  const restored = screen.getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement;
  expect(restored.value).toBe('Keep this draft');
  expect([restored.selectionStart, restored.selectionEnd]).toEqual([5, 9]);
});

it('amends from the composer and restores the untouched draft afterwards', async () => {
  const { request } = openChanges('amend-mode');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  const base = request.getMockImplementation()!;
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname.endsWith('/commit') && url.searchParams.get('amend') === '1' && !init?.method?.match(/POST/i)) {
      return Response.json({ message: 'Original subject', paths: ['docs/setup.md'], count: 1 });
    }
    return base(path, init);
  });
  preferences.setDraft('amend-mode', 'Next commit draft');

  await fireEvent.click(screen.getByRole('checkbox', { name: 'Amend' }));
  const field = await screen.findByRole('textbox', { name: 'Amended commit message' });
  expect((field as HTMLTextAreaElement).value).toBe('Original subject');
  expect(screen.getByRole('checkbox', { name: 'Include 1 staged file' })).toHaveProperty('checked', true);
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Include 1 staged file' }));
  expect(screen.getByRole('button', { name: 'Save message' })).toHaveProperty('disabled', true);
  await fireEvent.input(field, { target: { value: 'Better subject' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Save message' }));

  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Commit message' })).toHaveProperty('value', 'Next commit draft'));
  const apply = request.mock.calls.find(([path, init]) => String(path).includes('/commit') && init?.method?.match(/POST/i));
  expect(new URL(String(apply![0]), window.location.origin).searchParams.get('amend')).toBe('message');
  expect(new URL(String(apply![0]), window.location.origin).searchParams.get('head')).toBe('old-tip');
  expect(String(apply![1]?.body)).toContain('Better subject');
  preferences.setDraft('amend-mode', '');
});
