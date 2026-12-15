import { tick } from 'svelte';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../../stores/checkout.svelte';
import { workspaceStore } from '../../stores/workspace.svelte';
import { toasts } from '../../stores/toast.svelte';
import { preferences } from '../../stores/preferences.svelte';
import { toolTabs } from '../../stores/toolTabs.svelte';
import OperationBanners from '../checkout/OperationBanners.svelte';
import LocalChangesView from './LocalChangesView.svelte';

function openChanges(checkout: string, conflicts: string[] = [], extraFiles: string[] = [], operation = '') {
  let unstaged = ['src/app.ts', 'docs/setup.md', 'README.md'];
  let staged = ['docs/setup.md'];
  let untracked = ['scratch.md', ...extraFiles];
  let tree = 0;
  let head = 'old-tip';
  const request = vi.fn(async (path: string, init?: RequestInit) => {
    const url = new URL(path, window.location.origin);
    switch (url.pathname.split('/').at(-1)) {
      case 'status':
        return Response.json({
          root: `/projects/${url.pathname.split('/')[2]}/Staging example`,
          repo: 'Staging example', branch: 'main', stagedCount: staged.length,
          tree: `index-${tree}`, head, currentRef: 'refs/heads/main', unstaged, staged, untracked,
        });
      case 'action': return Response.json({ conflicts, operation });
      case 'branches': return Response.json(['main']);
      case 'patch': {
        const file = url.searchParams.get('file');
        return Response.json({
          text: `diff --git a/${file} b/${file}\nindex 1234..5678 100644\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-original\n+edited\n`,
          token: `${url.searchParams.get('area')}:${file}`,
        });
      }
      case 'file-patch': return url.searchParams.get('mode') === 'review'
        ? Response.json({ token: 'reviewed-patch', bytes: 100 })
        : new Response('The selected patch changed.', { status: 400 });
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
        head = 'new-tip';
        return Response.json({ id: head, currentRef: 'refs/heads/main' });
      case 'history': return Response.json({ rows: [] });
      default: return Response.json(null);
    }
  });
  vi.stubGlobal('fetch', request);
  const onaction = vi.fn();
  checkoutStore.configure(checkout);
  render(LocalChangesView, { onaction });
  return { onaction, request, moveHead: (tip: string) => { head = tip; }, changeIndexExternally: () => tree++ };
}

afterEach(() => {
  cleanup();
  checkoutStore.dispose();
  vi.unstubAllGlobals();
  localStorage.removeItem('branchwork.after-staging');
});

it('guides the first commit and preserves the draft when Git needs an identity', async () => {
  const { request, moveHead } = openChanges('first-commit');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  moveHead('');
  const base = request.getMockImplementation()!;
  let empty = true;
  let needsIdentity = true;
  request.mockImplementation(async (path, init) => {
    if (path.includes('/commit?') && init?.method === 'POST' && needsIdentity) {
      return new Response('Author identity unknown\n\nRun git config --global user.name', { status: 400 });
    }
    const response = await base(path, init);
    if (!path.endsWith('/status')) return response;
    const status = await response.json();
    const staged = empty ? [] : status.staged;
    return Response.json({ ...status, staged, stagedCount: staged.length, changedCount: staged.length, untracked: [], unstaged: [] });
  });
  await checkoutStore.refresh();
  expect(await screen.findByText(/stage it here to make your first commit on main/)).toBeTruthy();
  expect(screen.queryByText('Review stashes…')).toBeNull();

  empty = false;
  await checkoutStore.refresh();
  const draft = screen.getByRole('textbox', { name: 'Commit message' });
  await fireEvent.input(draft, { target: { value: 'Start project' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  const alert = await screen.findByRole('alert');
  expect(alert.querySelector('code')?.textContent).toContain('git config user.email');
  expect(alert.querySelector('details')?.textContent).toContain('Author identity unknown');
  expect(draft).toHaveProperty('value', 'Start project');
  expect(document.activeElement).toBe(draft);
  needsIdentity = false;
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  expect(await screen.findByText('Commit created.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Review stashes…')).toBeTruthy();
});

it('previews the first file and follows arrow navigation in the visible file list', async () => {
  const { onaction } = openChanges('arrow-navigation', ['conflict.ts']);
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));

  const first = screen.getByRole('button', { name: 'src/app.ts' });
  expect(first.textContent?.trim()).toBe('app.ts');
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

it('follows the resolved conflict through refresh and ends on Review recovery without stealing focus', async () => {
  const id = 'follow-resolutions';
  const conflicts = ['first', 'second', 'third'];
  const { onaction } = openChanges(id, conflicts, [], 'merge');
  render(OperationBanners, { onaction });
  await screen.findByRole('button', { name: 'Resolve conflict in second' });
  async function stage(file: string, moveFocus = false) {
    toolTabs.open(id, { kind: 'conflict', file });
    await tick();
    if (moveFocus) screen.getByRole('textbox', { name: 'Find changed files' }).focus();
    toolTabs.close(id, toolTabs.active(id)!.key);
    conflicts.splice(conflicts.indexOf(file), 1);
    await checkoutStore.refresh();
    await tick();
  }
  await stage('second');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Resolve conflict in third' }));
  await stage('third', true);
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Find changed files' }));
  screen.getByRole('button', { name: 'Resolve conflict in first' }).focus();
  await stage('first');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review recovery' }));
});

it('keeps distinguishing folders beside duplicate names through filtering without shortening a partial file twice', async () => {
  const name = 'long-shared-file-name.ts';
  const left = `packages/client/src/${name}`;
  const right = `packages/server/src/${name}`;
  openChanges('duplicate-paths', [], [left, right]);
  const file = await screen.findByRole('button', { name: left });
  expect(file.title).toBe(left);
  expect(screen.getByText('…/client/src/')).toBeTruthy();
  expect(screen.getByText('…/server/src/')).toBeTruthy();
  expect(screen.getAllByText('docs/')).toHaveLength(2);
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: 'server' } });
  expect(screen.queryByText('…/client/src/')).toBeNull();
  expect(screen.getByText('…/server/src/')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: right }));
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:' + right));
});

it('checks only the chosen side of a partial file from the gutter without moving its preview', async () => {
  const { request } = openChanges('selection-gutter');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.click(screen.getByRole('button', { name: 'Select files' }));
  const staged = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select staged docs/setup.md' });
  const unstaged = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select unstaged docs/setup.md' });
  await fireEvent.click(staged.labels![0]);
  expect(staged.checked).toBe(true);
  expect(unstaged.checked).toBe(false);
  expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts');
  expect(request.mock.calls.some(([url]) => url.includes('/index'))).toBe(false);
});

it('announces each partial file side and its Space action independently of the context menu', async () => {
  openChanges('file-actions');
  const unstaged = await screen.findByRole('button', {
    name: 'docs/setup.md', description: 'Unstaged changes. Some edits are staged. Enter previews. Space stages this file. Shift+F10 for actions.',
  });
  const staged = screen.getByRole('button', {
    name: 'docs/setup.md', description: 'Staged changes. Unstaged edits remain. Enter previews. Space unstages this file. Shift+F10 for actions.',
  });
  for (const row of [unstaged, staged]) {
    expect(row.hasAttribute('aria-haspopup')).toBe(false);
    expect(row.getAttribute('aria-keyshortcuts')?.split(' ')).toEqual(expect.arrayContaining(['Shift+F10', 'Space', 'F4']));
    await fireEvent.click(row);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(checkoutStore.selectedArea).toBe(row === staged ? 'staged' : 'unstaged');
    await fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    const action = screen.getByRole('menuitem', { name: row === staged ? 'Unstage file' : 'Stage file' });
    await fireEvent.keyDown(action, { key: 'Escape' });
    expect(document.activeElement).toBe(row);
  }
  expect(screen.getByRole('button', { name: 'Export patch' }).getAttribute('aria-haspopup')).toBe('menu');
});

it('targets the file under the pointer or its visible checked selection, and keeps focus after staging', async () => {
  const { request } = openChanges('file-menu');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.click(screen.getByRole('button', { name: 'Select files' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Select unstaged src/app.ts' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Select unstaged docs/setup.md' }));

  const outside = screen.getByRole('button', {
    name: 'README.md', description: 'Unstaged changes. Enter previews. Space stages this file. Shift+F10 for actions.',
  });
  expect(screen.getByRole('button', {
    name: 'docs/setup.md', description: 'Unstaged changes. Some edits are staged. Enter previews. Space stages 2 selected files. Shift+F10 for actions.',
  })).toBeTruthy();
  await fireEvent.contextMenu(outside);
  const single = screen.getByRole('menu', { name: 'Actions for README.md · Unstaged' });
  expect(within(single).getByRole('menuitem', { name: 'Stage file' })).toBeTruthy();
  await fireEvent.keyDown(within(single).getByRole('menuitem', { name: 'Show diff' }), { key: 'Escape' });
  expect(document.activeElement).toBe(outside);
  expect(checkoutStore.selectedFile).toBe('src/app.ts');

  const selected = screen.getByRole('button', { name: 'src/app.ts', description: /Space stages 2 selected files/ });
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

it('right-clicks a group to target every file it contains instead of opening the browser menu', async () => {
  const { request } = openChanges('group-menu', [], ['src/lib/a.ts', 'src/lib/b.ts']);
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  const untracked = within(screen.getByRole('region', { name: 'Untracked' }));
  const group = untracked.getByRole('button', { name: 'Untracked 3' });
  const open = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
  await fireEvent(group, open);
  expect(open.defaultPrevented).toBe(true);
  const menu = screen.getByRole('menu', { name: 'Actions for Untracked · 3 files' });
  expect(within(menu).getByRole('menuitem', { name: 'Copy file paths' })).toBeTruthy();
  expect(within(menu).queryByRole('menuitem', { name: /Show diff/ })).toBeNull();
  await fireEvent.keyDown(menu, { key: 'Escape' });
  expect(document.activeElement).toBe(group);

  await fireEvent.contextMenu(group);
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Stage 3 files' }));
  await waitFor(() => expect(checkoutStore.status?.untracked).toEqual([]));
  const writes = request.mock.calls.filter(([url]) => url.includes('op=stage-batch'));
  expect(writes.map(([, options]) => options?.body)).toEqual(['scratch.md\0src/lib/a.ts\0src/lib/b.ts']);
});

it('right-clicks a tree folder to target its nested files even while folded', async () => {
  const { request } = openChanges('folder-menu', [], ['src/lib/a.ts', 'src/lib/b.ts']);
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.click(screen.getByRole('button', { name: 'Tree view' }));
  const untracked = within(screen.getByRole('region', { name: 'Untracked' }));
  const folder = untracked.getByRole('button', { name: 'src' });
  await fireEvent.click(folder);
  expect(folder.getAttribute('aria-expanded')).toBe('false');
  await fireEvent.contextMenu(folder);
  const menu = screen.getByRole('menu', { name: 'Actions for folder src · Untracked' });
  expect(within(menu).getByRole('menuitem', { name: 'Copy file paths' })).toBeTruthy();
  await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Stage 2 files' }));
  await waitFor(() => expect(checkoutStore.status?.untracked).toEqual(['scratch.md']));
  const writes = request.mock.calls.filter(([url]) => url.includes('op=stage-batch'));
  expect(writes.map(([, options]) => options?.body)).toEqual(['src/lib/a.ts\0src/lib/b.ts']);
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

it('offers Push from the commit result only while that commit is still the tip', async () => {
  const { onaction, moveHead } = openChanges('commit-next-action');
  toasts.notify('Hunk staged.', 'success');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Save work' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  await waitFor(() => expect(checkoutStore.lastCommit?.id).toBe('new-tip'));
  await waitFor(() => expect(checkoutStore.busy).toBe(false));
  const push = screen.getByRole('button', { name: 'Push…' });
  expect(push).toHaveProperty('disabled', false);
  await fireEvent.click(push);
  expect(onaction).toHaveBeenCalledWith('network:push');

  expect(screen.getByText('Commit created.')).toBeTruthy();
  expect(toasts.items.some(item => item.tone === 'success')).toBe(false);
  moveHead('old-tip');
  await checkoutStore.refresh();
  expect(screen.queryByRole('button', { name: 'Push…' })).toBeNull();
  expect(screen.queryByText('Commit created.')).toBeNull();
});

function holdWrite(request: ReturnType<typeof openChanges>['request'], endpoint: string) {
  const base = request.getMockImplementation()!;
  let release!: (response?: Response) => void;
  const wait = new Promise<Response | undefined>(resolve => { release = resolve; });
  request.mockImplementation(async (path, init) => {
    if (new URL(path, location.origin).pathname.endsWith('/' + endpoint)) {
      if (init?.method === 'POST') return (await wait) ?? base(path, init);
      if (endpoint === 'commit') return Response.json({ message: 'Original', count: 1 });
    }
    return base(path, init);
  });
  return release;
}

async function switchCheckout(id: string) {
  cleanup();
  checkoutStore.configure(id);
  render(LocalChangesView, { onaction: vi.fn() });
  await waitFor(() => expect(checkoutStore.status?.head).toBeTruthy());
}

it('keeps an interrupted amendment and failure on its branch and requires a fresh decision after the tip moves', async () => {
  const { request, moveHead } = openChanges('amend-origin');
  const fail = holdWrite(request, 'commit');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  preferences.setDraft('amend-origin', 'Next commit');
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Amend' }));
  const field = await screen.findByRole('textbox', { name: 'Amended commit message' }) as HTMLTextAreaElement;
  await fireEvent.input(field, { target: { value: 'Reworded subject' } });
  field.setSelectionRange(2, 6);
  await fireEvent.select(field);
  await fireEvent.click(screen.getByRole('button', { name: 'Amend commit' }));
  expect(checkoutStore.busy).toBe(true);
  await switchCheckout('amend-other');
  expect(screen.getByRole('textbox', { name: 'Commit message' })).toHaveProperty('disabled', false);
  fail(new Response('Hook rejected the edit', { status: 400 }));
  await waitFor(() => expect(toasts.items.some(item => item.detail?.includes('Hook rejected the edit'))).toBe(true));
  expect(screen.queryByText('Hook rejected the edit')).toBeNull();

  moveHead('another-tip');
  await switchCheckout('amend-origin');
  const restored = screen.getByRole('textbox', { name: 'Amended commit message' }) as HTMLTextAreaElement;
  expect(restored.value).toBe('Reworded subject');
  expect([restored.selectionStart, restored.selectionEnd]).toEqual([2, 6]);
  expect(screen.getByText('Hook rejected the edit')).toBeTruthy();
  expect(toasts.items.some(item => item.detail?.includes('Hook rejected the edit'))).toBe(false);
  expect(screen.getByText(/latest commit changed/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Amend commit' })).toHaveProperty('disabled', true);
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Amend' }));
  expect(screen.getByRole('textbox', { name: 'Commit message' })).toHaveProperty('value', 'Next commit');
  expect(screen.queryByText('Hook rejected the edit')).toBeNull();
  await switchCheckout('amend-other');
  await switchCheckout('amend-origin');
  expect(screen.queryByRole('textbox', { name: 'Amended commit message' })).toBeNull();
});

it('shows an offscreen commit result only in the checkout that wrote it', async () => {
  const { request } = openChanges('commit-origin');
  const finish = holdWrite(request, 'commit');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Save work' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  await switchCheckout('commit-other');
  await fireEvent.input(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Save work' } });
  finish();
  await waitFor(() => expect(preferences.drafts['commit-origin']).toBe(''));
  expect(screen.getByRole('textbox', { name: 'Commit message' })).toHaveProperty('value', 'Save work');
  expect(screen.queryByText('Push…')).toBeNull();
  const notice = toasts.items.find(item => item.message === 'Commit created.');
  expect(notice?.detail).toBe('/projects/commit-origin/Staging example · main');
  await switchCheckout('commit-origin');
  expect(screen.getByRole('button', { name: 'Push…' })).toHaveProperty('disabled', false);
  expect(toasts.items.some(item => item.id === notice?.id)).toBe(false);
  expect(screen.getByRole('textbox', { name: 'Commit message' })).toHaveProperty('value', '');
  await switchCheckout('commit-other');
  expect(screen.queryByText('Push…')).toBeNull();
});

function namesakes(...ids: string[]) {
  return ids.map(id => ({
    id, name: 'Staging example', path: `/projects/${id}/Staging example`, branch: 'main', changed: 1,
    ahead: null, behind: null, operation: null, error: null, tracking: null, progress: null, checkedAt: null,
  }));
}

it('names the exact checkout and branch before discarding uncommitted work', async () => {
  const previous = workspaceStore.repos;
  workspaceStore.repos = namesakes('home', 'work', 'backup');
  try {
    openChanges('work');
    await screen.findByRole('button', { name: 'Discard hunk' });
    await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: 'README' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Discard…' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Discard local changes' }));
    expect(dialog.getByText('…/work/Staging example · main')).toBeTruthy();
  } finally {
    workspaceStore.repos = previous;
  }
});

it.each(['accepted', 'rejected'])('identifies the original checkout when a hook is %s while editing a namesake', async outcome => {
  const source = 'source-' + outcome;
  const other = 'other-' + outcome;
  const previous = workspaceStore.repos;
  workspaceStore.repos = namesakes(source, other);
  try {
    const { request } = openChanges(source);
    const finish = holdWrite(request, 'commit');
    await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
    const draft = () => screen.getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement;
    await fireEvent.input(draft(), { target: { value: 'Save work' } });
    draft().setSelectionRange(2, 6);
    await fireEvent.select(draft());
    await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
    await switchCheckout(other);
    await fireEvent.input(draft(), { target: { value: 'Another task' } });
    draft().setSelectionRange(3, 3);
    const rejected = outcome === 'rejected';
    finish(rejected ? new Response('Check the subject', { status: 400 }) : undefined);
    const detail = `…/${source}/Staging example · main` + (rejected ? ' — Check the subject' : '');
    await waitFor(() => expect(toasts.items).toContainEqual(expect.objectContaining({
      message: rejected ? 'Commit failed.' : 'Commit created.', detail,
    })));
    expect(draft().value).toBe('Another task');
    expect(draft().selectionStart).toBe(3);
    await switchCheckout(source);
    expect(draft().value).toBe(rejected ? 'Save work' : '');
    if (rejected) expect([draft().selectionStart, draft().selectionEnd]).toEqual([2, 6]);
    expect(toasts.items.some(item => item.detail === detail)).toBe(false);
  } finally {
    workspaceStore.repos = previous;
  }
});

it('retires a background commit notification if its tip changes before returning', async () => {
  const { request, moveHead } = openChanges('commit-offscreen');
  const finish = holdWrite(request, 'commit');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Save work' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  cleanup(); // The Log is open in the same checkout.
  finish();
  await waitFor(() => expect(checkoutStore.busy).toBe(false));
  const notice = checkoutStore.lastCommit!.toastId;
  expect(toasts.items.some(item => item.id === notice)).toBe(true);
  moveHead('another-tip');
  await checkoutStore.refresh();
  expect(toasts.items.some(item => item.id === notice)).toBe(false);
  expect(checkoutStore.lastCommit).toBeUndefined();
});

it('keeps focus on the new task while a commit hook runs', async () => {
  const { request } = openChanges('commit-interruption');
  const finish = holdWrite(request, 'commit');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Save work' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  search.focus();
  finish();
  await waitFor(() => expect(checkoutStore.busy).toBe(false));
  expect(document.activeElement).toBe(search);
});

it('returns to the draft after rejection and offers the commit when the last change succeeds', async () => {
  const { request } = openChanges('commit-retry');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  const draft = screen.getByRole('textbox', { name: 'Commit message' });
  await fireEvent.input(draft, { target: { value: 'Save work' } });
  const commit = screen.getByRole('button', { name: 'Commit staged' });
  request.mockResolvedValueOnce(new Response('Check the subject', { status: 400 }));
  commit.focus();
  await fireEvent.click(commit);
  await waitFor(() => expect(document.activeElement).toBe(draft));
  expect(draft).toHaveProperty('value', 'Save work');
  expect(screen.getByText('Check the subject')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Stage all unstaged files' }));
  await waitFor(() => expect(checkoutStore.staging).toBe(false));
  await fireEvent.click(screen.getByRole('button', { name: 'Stage all untracked files' }));
  await waitFor(() => expect(checkoutStore.staging).toBe(false));
  commit.focus();
  await fireEvent.click(commit);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'View commit' })));
  await waitFor(() => expect(checkoutStore.busy).toBe(false));
  expect(screen.queryByText('Check the subject')).toBeNull();
});

it('resumes a pending stage after a round trip and keeps Undo scoped even with identical snapshots', async () => {
  const { request, changeIndexExternally } = openChanges('stage-origin');
  const finish = holdWrite(request, 'index');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  const stage = () => screen.getByRole('button', { name: 'Stage src/app.ts' });
  await fireEvent.click(stage());
  await switchCheckout('stage-other');
  expect(stage()).toHaveProperty('disabled', false);
  await switchCheckout('stage-origin');
  expect(stage()).toHaveProperty('disabled', true);
  finish();
  await waitFor(() => expect(checkoutStore.staging).toBe(false));
  expect(screen.getByRole('button', { name: 'Unstage src/app.ts' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Undo staging' })).toBeTruthy();
  await switchCheckout('stage-other');
  expect(screen.queryByText('Undo staging')).toBeNull();
  changeIndexExternally();
  await switchCheckout('stage-origin');
  expect(screen.queryByText('Undo staging')).toBeNull();
});

it('names the source of a delayed stage even before the workspace list has loaded', async () => {
  const { request } = openChanges('stage-personal');
  const finish = holdWrite(request, 'index');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.click(screen.getByRole('button', { name: 'Stage src/app.ts' }));
  await switchCheckout('stage-work');
  finish();
  await waitFor(() => expect(toasts.items).toContainEqual(expect.objectContaining({
    message: 'Staged 1 file.', detail: '/projects/stage-personal/Staging example · main',
  })));
  expect(screen.queryByText('Undo staging')).toBeNull();
});

it('keeps a delayed hunk disabled across a checkout round trip and refreshes a rejected edit', async () => {
  const { request, changeIndexExternally } = openChanges('hunk-origin');
  const fail = holdWrite(request, 'stage');
  await fireEvent.click(await screen.findByRole('button', { name: 'Stage hunk' }));
  await switchCheckout('hunk-other');
  expect(await screen.findByRole('button', { name: 'Stage hunk' })).toHaveProperty('disabled', false);
  await switchCheckout('hunk-origin');
  const hunk = await screen.findByRole('button', { name: 'Stage hunk' });
  expect(hunk).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: 'Discard hunk' })).toHaveProperty('disabled', true);
  changeIndexExternally();
  fail(new Response('Hunk changed externally', { status: 409 }));
  await waitFor(() => expect(checkoutStore.status?.tree).toBe('index-1'));
  await waitFor(() => expect(hunk).toHaveProperty('disabled', false));
  await waitFor(() => expect(toasts.items.some(item => item.message === 'Hunk changed externally')).toBe(true));
  expect(request.mock.calls.filter(([url]) => url.includes('/stage?'))).toHaveLength(1);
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

it('keeps checked patch exports in their group and makes combining both sides explicit', async () => {
  const { request } = openChanges('export-selection');
  const [unstaged, staged] = await screen.findAllByRole('button', { name: 'docs/setup.md' });
  const exports = () => screen.getAllByRole('menuitem').map(item => item.textContent).filter(label => label.startsWith('Export'));
  const close = () => fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await fireEvent.contextMenu(unstaged);
  expect(exports()).toEqual(['Export staged patch…', 'Export unstaged patch…', 'Export patch since last commit…']);
  await close();
  await fireEvent.click(screen.getByRole('button', { name: 'Select files' }));
  await fireEvent.click(screen.getByLabelText('Select unstaged docs/setup.md'));
  await fireEvent.click(screen.getByLabelText('Select unstaged README.md'));
  await fireEvent.click(screen.getByLabelText('Select staged docs/setup.md'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: 'docs' } });
  await fireEvent.keyDown(staged, { key: 'F10', shiftKey: true });
  expect(exports()).toEqual(['Export staged patch…', 'Export staged + unstaged patch…']);
  await close();
  expect(document.activeElement).toBe(staged);
  await fireEvent.click(screen.getAllByRole('button', { name: 'Export selected' })[0]);
  expect(exports()).toEqual(['Export unstaged patch…', 'Export staged + unstaged patch…']);
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Export unstaged patch…' }));
  await waitFor(() => expect(toasts.items.some(item => item.message === 'The selected patch changed.')).toBe(true));
  const exportsRequested = request.mock.calls.filter(([url]) => url.includes('/file-patch?'));
  expect(exportsRequested.map(([url, init]) => [new URL(url, location.origin).searchParams.get('area'), init?.body]))
    .toEqual([['unstaged', 'docs/setup.md'], ['unstaged', 'docs/setup.md']]);
  expect(screen.getByLabelText('Select unstaged docs/setup.md')).toHaveProperty('checked', true);
  expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Export selected' })[0]);
});

it('blocks hidden exports and only exports the index in staged review', async () => {
  openChanges('export-review');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  const toolbar = screen.getByRole('button', { name: 'Export patch' });
  await fireEvent.click(screen.getByRole('button', { name: 'Unstaged 3' }));
  expect(toolbar).toHaveProperty('disabled', true);
  await fireEvent.contextMenu(toolbar);
  expect(screen.queryByRole('menu')).toBeNull();
  window.dispatchEvent(new CustomEvent('branchwork:review-staged'));
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:docs/setup.md'));
  await fireEvent.click(toolbar);
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Export staged patch…']);
});

it('clears the active file filter without leaving staged review or losing checks and drafts', async () => {
  const { request } = openChanges('escape-filter');
  const file = await screen.findByRole('button', { name: 'src/app.ts' });
  const search = screen.getByLabelText('Find changed files');
  const draft = screen.getByLabelText('Commit message');
  await fireEvent.input(draft, { target: { value: 'in progress' } });
  await fireEvent.keyDown(file, { key: 'a', ctrlKey: true });
  await fireEvent.input(search, { target: { value: 'src' } });
  window.dispatchEvent(new CustomEvent('branchwork:review-staged'));
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:docs/setup.md'));
  search.focus();
  await fireEvent.input(search, { target: { value: 'none' } });
  await fireEvent.keyDown(search, { key: 'Escape' });
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole('button', { name: 'docs/setup.md' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(search).toHaveProperty('value', 'src');
  search.focus();
  await fireEvent.keyDown(search, { key: 'Escape' });
  expect(document.activeElement).toBe(search);
  expect(screen.getByLabelText('Select unstaged README.md')).toHaveProperty('checked', true);
  expect(draft).toHaveProperty('value', 'in progress');
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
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
  expect(screen.getByRole('button', {
    name: 'docs/setup.md', description: /Staged changes. Unstaged edits remain. Enter previews. Space unstages this file./,
  })).toBeTruthy();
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
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: 'src' } });
  expect(screen.getByRole('button', { name: 'Amend commit with 1 staged file · 1 hidden' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Include 1 staged file · 1 hidden' }));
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

it('switches sides of a partial file in the expanded diff without changing the index or losing the review filter', async () => {
  const { request } = openChanges('partial-switch');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  expect(screen.queryByRole('button', { name: /Show staged changes for/ })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Review partially staged' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Expand diff' }));
  const diff = within(screen.getByRole('region', { name: 'Maximized diff' }));
  const toggle = diff.getByRole('button', { name: 'Show unstaged changes for docs/setup.md' });
  toggle.focus();
  await fireEvent.click(toggle);
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:docs/setup.md'));
  expect(document.activeElement).toBe(toggle);
  expect(diff.queryByRole('button', { name: 'Discard hunk' })).toBeNull();
  await fireEvent.click(diff.getByRole('button', { name: 'Show staged changes for docs/setup.md' }));
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:docs/setup.md'));
  await fireEvent.click(diff.getByRole('button', { name: 'Restore diff' }));
  expect(screen.getByText('Partially staged files')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('leaves staged review after committing and shows the remaining edits in the same file', async () => {
  openChanges('commit-from-review');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  await fireEvent.input(search, { target: { value: 'docs' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Review partially staged' }));
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('staged:docs/setup.md'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'First part' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Commit staged' }));
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:docs/setup.md'));
  await waitFor(() => expect(search).toHaveProperty('value', 'docs'));
  expect(screen.queryByText('Partially staged files')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'docs/setup.md' }));
  expect(screen.getByRole('button', { name: 'Stage hunk' })).toBeTruthy();
});

it('makes the entire index explicit through filtering and partial review, then restores the filter', async () => {
  const { request } = openChanges('commit-scope');
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.click(screen.getByRole('button', { name: 'Stage src/app.ts' }));
  await waitFor(() => expect(checkoutStore.staging).toBe(false));
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  const message = screen.getByRole('textbox', { name: 'Commit message' });
  await fireEvent.input(message, { target: { value: 'Save both' } });
  await fireEvent.input(search, { target: { value: 'docs' } });
  const commit = screen.getByRole('button', { name: 'Commit 2 staged files including 1 hidden file' });
  expect(commit).toHaveProperty('disabled', false);
  expect(screen.getByText('2 staged files · 1 hidden').id).toBe(message.getAttribute('aria-describedby'));
  await fireEvent.click(screen.getByRole('button', { name: 'Review partially staged' }));
  expect(screen.getByText('2 staged files · 1 hidden')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'src/app.ts' })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Review all staged' }));
  expect(screen.getByRole('button', { name: 'src/app.ts' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'docs/setup.md' }));
  expect(screen.getByText('2 staged files')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(search).toHaveProperty('value', 'docs');
  expect(message).toHaveProperty('value', 'Save both');
  expect(screen.getByText('2 staged files · 1 hidden')).toBeTruthy();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

it('reveals collapsed groups and folded folders during staged review without losing their state', async () => {
  openChanges('commit-folds');
  const staged = within(await screen.findByRole('region', { name: 'Staged' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Tree view' }));
  await fireEvent.click(staged.getByRole('button', { name: 'docs' }));
  expect(screen.getByText('1 staged file · 1 hidden')).toBeTruthy();
  await fireEvent.click(staged.getByRole('button', { name: 'Staged 1' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Review all staged' }));
  expect(document.activeElement).toBe(staged.getByRole('button', { name: 'docs/setup.md' }));
  expect(screen.getByRole('button', { name: 'Commit staged' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(staged.queryByRole('button', { name: 'docs' })).toBeNull();
  expect(screen.getByText('1 staged file · 1 hidden')).toBeTruthy();
  await fireEvent.click(staged.getByRole('button', { name: 'Staged 1' }));
  expect(staged.getByRole('button', { name: 'docs' }).getAttribute('aria-expanded')).toBe('false');
});

it('limits group actions to shown rows and preserves hidden checks until explicitly cleared', async () => {
  const { request } = openChanges('folded-files');
  const row = await screen.findByRole('button', { name: 'src/app.ts' });
  const unstaged = within(screen.getByRole('region', { name: 'Unstaged' }));
  await fireEvent.keyDown(row, { key: 'a', ctrlKey: true });
  await fireEvent.click(screen.getByRole('button', { name: 'Tree view' }));
  await fireEvent.click(unstaged.getByRole('button', { name: 'src' }));
  expect(screen.getByText('2 selected here · skipping 1 hidden')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Clear selection' })).toBeTruthy();
  await fireEvent.click(unstaged.getByRole('button', { name: 'Stage selected (2)' }));
  await waitFor(() => expect(checkoutStore.status?.unstaged).toEqual(['src/app.ts']));
  const writes = request.mock.calls.filter(([url]) => url.includes('op=stage-batch'));
  expect(writes.map(([, options]) => options?.body)).toEqual(['docs/setup.md\0README.md']);
  expect(screen.getByText('The selected file is hidden')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
  const search = screen.getByRole('textbox', { name: 'Find changed files' });
  await fireEvent.input(search, { target: { value: 'src' } });
  expect(unstaged.getByRole('checkbox', { name: 'Select unstaged src/app.ts' })).toHaveProperty('checked', true);
  await fireEvent.input(search, { target: { value: 'README' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Deselect hidden' }));
  await fireEvent.input(search, { target: { value: 'src' } });
  expect(screen.getByRole('checkbox', { name: 'Select unstaged src/app.ts' })).toHaveProperty('checked', false);
});

it('reviews only selected, visible tracked files and locks stale discard confirmation', async () => {
  const { request } = openChanges('checked-discard');
  const base = request.getMockImplementation()!;
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.includes('discard-unstaged') && init?.method === 'POST') {
      return new Response('The file changed.', { status: 409 });
    }
    return base(path, init);
  });
  const row = await screen.findByRole('button', { name: 'src/app.ts' });
  await fireEvent.keyDown(row, { key: 'a', metaKey: true });
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: 'md' } });
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Select unstaged README.md' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Discard selected…' }));
  const review = within(screen.getByRole('dialog', { name: 'Discard local changes' }));
  expect(review.getAllByRole('checkbox').map(item => (item as HTMLInputElement).value)).toEqual(['docs/setup.md']);
  const apply = review.getByRole('button', { name: 'Discard 1 file' });
  await waitFor(() => expect(apply).toHaveProperty('disabled', false));
  await fireEvent.click(apply);
  await fireEvent.click(await review.findByRole('button', { name: 'Back to changes' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(request.mock.calls.filter(([url, init]) => url.includes('discard-unstaged') && init?.method === 'POST')).toHaveLength(1);
  expect(screen.getByText('1 selected here · skipping 1 hidden')).toBeTruthy();
});

it('preserves edited amend text when the index changes and makes including the new selection explicit', async () => {
  const { request, changeIndexExternally, moveHead } = openChanges('amend-retry');
  await waitFor(() => expect(checkoutStore.status?.head).toBe('old-tip'));
  const base = request.getMockImplementation()!;
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.includes('/commit?') && init?.method !== 'POST') {
      return Response.json({ message: 'Original', count: 1, paths: ['docs/setup.md'] });
    }
    return base(path, init);
  });
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Amend' }));
  const field = await screen.findByRole('textbox', { name: 'Amended commit message' });
  await fireEvent.input(field, { target: { value: 'Keep this edit' } });
  changeIndexExternally();
  await checkoutStore.refresh();
  expect(screen.getByRole('button', { name: 'Amend commit' })).toHaveProperty('disabled', true);
  await fireEvent.click(screen.getByRole('button', { name: 'Refresh amend review' }));
  expect(await screen.findByRole('checkbox', { name: 'Include 1 staged file' })).toHaveProperty('checked', false);
  expect(field).toHaveProperty('value', 'Keep this edit');
  expect(screen.getByRole('button', { name: 'Save message' })).toHaveProperty('disabled', false);
  moveHead('different-tip');
  await checkoutStore.refresh();
  expect(screen.getByRole('button', { name: 'Save message' })).toHaveProperty('disabled', true);
  expect(screen.queryByRole('button', { name: 'Refresh amend review' })).toBeNull();
  expect(request.mock.calls.some(([url, init]) => url.includes('/commit?') && init?.method === 'POST')).toBe(false);
});

it('refreshes and confirms deletion after dismissing the untracked file dialog', async () => {
  const { request } = openChanges('delete-untracked');
  const base = request.getMockImplementation()!;
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (new URL(path, location.origin).pathname.endsWith('/delete-untracked')) {
      return Response.json(init?.method === 'POST'
        ? { ok: true }
        : { token: 'review', files: [{ path: 'scratch.md', bytes: 12, symlink: false }] });
    }
    return base(path, init);
  });
  await fireEvent.click(await screen.findByRole('button', { name: 'Delete untracked file: scratch.md' }));
  const review = within(screen.getByRole('dialog', { name: 'Delete untracked files' }));
  expect(review.getByText('Staging example · main')).toBeTruthy();
  await review.findByText('12 bytes');
  const count = request.mock.calls.filter(([url]) => url.includes('/status')).length;
  await fireEvent.click(review.getByRole('button', { name: 'Delete 1 file' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(toasts.items.some(item => item.message === 'Deleted 1 untracked file.')).toBe(true));
  expect(request.mock.calls.filter(([url]) => url.includes('/status')).length).toBeGreaterThan(count);
});

it('refreshes a rejected hunk before returning to its patch', async () => {
  const { request } = openChanges('stale-hunk');
  const base = request.getMockImplementation()!;
  let modified = false;
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.includes('/discard-hunk?')) {
      if (init?.method !== 'POST') return Response.json({ token: 'review', staged: false, header: '@@ -1 +1 @@' });
      modified = true;
      return new Response('Patch changed', { status: 409 });
    }
    if (modified && path.includes('/patch?')) return Response.json({ text: 'updated', token: 'fresh' });
    return base(path, init);
  });
  await fireEvent.click(await screen.findByRole('button', { name: 'Discard hunk' }));
  const review = within(screen.getByRole('dialog', { name: 'Discard hunk' }));
  const apply = review.getByRole('button', { name: 'Discard hunk' });
  await waitFor(() => expect(apply).toHaveProperty('disabled', false));
  await fireEvent.click(apply);
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('fresh'));
  expect(apply).toHaveProperty('disabled', true);
  await fireEvent.click(review.getByRole('button', { name: 'Back to changes' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('stages a large filtered group in one request while keeping destructive and export limits', async () => {
  const paths = Array.from({ length: 201 }, (_, index) => `large/${'a'.repeat(160)}-${index}.txt`);
  const { request } = openChanges('large-group', [], paths);
  await waitFor(() => expect(checkoutStore.activePatchToken).toBe('unstaged:src/app.ts'));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: 'large/' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Select files' }));
  await fireEvent.click(screen.getByLabelText('Select shown'));
  expect(screen.getByText('Delete selected…')).toHaveProperty('disabled', true);
  expect(screen.getByText('Export selected')).toHaveProperty('disabled', true);
  await fireEvent.contextMenu(screen.getByText('Export selected'));
  expect(screen.queryByRole('menu')).toBeNull();
  await fireEvent.click(screen.getByText('Stage selected (201)'));
  await waitFor(() => expect(checkoutStore.status?.untracked).toEqual(['scratch.md']));
  const writes = request.mock.calls.filter(([url]) => url.includes('op=stage-batch'));
  expect(writes.map(([, options]) => options?.body)).toEqual([paths.join('\0')]);
});

it('keeps a collapsed group’s selection and restores the full keyboard action scope after reopening it', async () => {
  const { request } = openChanges('collapse-checked');
  const first = await screen.findByRole('button', { name: 'src/app.ts' });
  await fireEvent.keyDown(first, { key: 'a', ctrlKey: true });
  const group = screen.getByRole('button', { name: 'Unstaged 3' });
  await fireEvent.click(group);
  expect(first.isConnected).toBe(false);
  expect(screen.getByText('All 3 selected files are hidden')).toBeTruthy();
  await fireEvent.click(group);
  expect(screen.getByText('3 selected')).toBeTruthy();
  expect(screen.getByLabelText('Select unstaged README.md')).toHaveProperty('checked', true);
  await fireEvent.keyDown(screen.getByRole('button', { name: 'README.md' }), { key: ' ' });
  await waitFor(() => expect(checkoutStore.status?.unstaged).toEqual([]));
  const writes = request.mock.calls.filter(([url]) => url.includes('op=stage-batch'));
  expect(writes.map(([, options]) => options?.body)).toEqual(['src/app.ts\0docs/setup.md\0README.md']);
});
