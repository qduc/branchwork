import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../../stores/checkout.svelte';
import { workspaceStore } from '../../stores/workspace.svelte';
import { toasts } from '../../stores/toast.svelte';
import WorktreesPanel from './WorktreesPanel.svelte';

afterEach(() => {
  cleanup();
  checkoutStore.dispose();
  vi.unstubAllGlobals();
});

function showWorktrees() {
  const source = { path: '/atlas', branch: 'main', head: 'tip', current: true, main: true };
  const linked = { path: '/projects/linked', branch: 'topic', head: 'abc123', openable: true, removable: true };
  const rows = [source, linked, { path: '/missing', missing: true }, { path: '/locked', locked: true, openable: true }];
  const request = vi.fn(async (path: string, options: RequestInit) => {
    const params = new URL(path, location.href).searchParams;
    if (params.get('op') === 'remove') {
      linked.branch = 'replacement';
      return new Response('The worktree changed.', { status: 400 });
    }
    if (params.get('op') === 'add') {
      const path = String(options.body);
      rows.push({ path, branch: 'available', head: 'def456', openable: true, removable: true });
      return Response.json({ path });
    }
    return Response.json(rows);
  });
  vi.stubGlobal('fetch', request);
  checkoutStore.id = 'source';
  checkoutStore.action = { branches: ['main', 'topic', 'available'].map(name => ({
    name, branch: name, ref: 'refs/heads/' + name, kind: 'local', oid: 'def456',
  })) };
  workspaceStore.canAdd = true;
  vi.spyOn(checkoutStore, 'refresh').mockResolvedValue();
  const oncheckout = vi.fn();
  render(WorktreesPanel, { oncheckout });
  const writes = () => request.mock.calls.filter(([, init]) => init.method === 'POST')
    .map(([path, options]) => ({ ...Object.fromEntries(new URL(path, location.href).searchParams), body: options.body }));
  return { writes, oncheckout, request };
}

it('clears just the worktree text filter and keeps arrow navigation, status and creation drafts', async () => {
  const { writes } = showWorktrees();
  await screen.findByText('/projects/linked');
  const search = screen.getByLabelText('Find worktrees');
  const path = screen.getByLabelText('New worktree path');
  await fireEvent.input(path, { target: { value: '/new' } });
  await fireEvent.change(screen.getByRole('combobox', { name: 'Worktree status' }), { target: { value: 'locked' } });
  search.focus();
  await fireEvent.input(search, { target: { value: 'missing' } });
  expect(screen.queryByText('/locked')).toBeNull();
  await fireEvent.keyDown(search, { key: 'Escape' });
  expect(document.activeElement).toBe(search);
  expect(screen.queryByText('/missing')).toBeNull();
  expect(path).toHaveProperty('value', '/new');
  await fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByTitle('Open /locked'));
  expect(writes()).toEqual([]);
});

it('limits suggestions to free branches and focuses the newly created worktree even after filtering', async () => {
  const { writes } = showWorktrees();
  await screen.findByText('/projects/linked');
  expect(document.activeElement).toBe(screen.getByLabelText('Find worktrees'));
  expect(screen.queryByText('Choose parent folder…')).toBeNull();
  const filter = screen.getByRole('combobox', { name: 'Worktree status' });
  await fireEvent.change(filter, { target: { value: 'locked' } });
  expect(screen.getByText('/locked')).toBeTruthy();
  expect(screen.queryByText('/missing')).toBeNull();
  expect(Array.from(document.querySelectorAll('datalist option'), option => option.getAttribute('value'))).toEqual(['available']);
  const branch = screen.getByLabelText('Find branch');
  await fireEvent.input(branch, { target: { value: 'topic' } });
  await fireEvent.input(screen.getByLabelText('New worktree path'), { target: { value: '/new' } });
  expect(screen.getByText('This branch is already checked out.')).toBeTruthy();
  await fireEvent.input(branch, { target: { value: 'available' } });
  await fireEvent.submit(document.getElementById('add-worktree')!);
  await screen.findByText('/new');
  expect(writes()).toEqual([{ op: 'add', ref: 'refs/heads/available', expected: 'def456', detached: '0', body: '/new' }]);
  expect(document.activeElement?.getAttribute('title')).toBe('Open /new');
});

it('shows the precise branch and commit, cancels without a write and retires a rejected removal review', async () => {
  const { writes } = showWorktrees();
  const remove = await screen.findByRole('button', { name: 'Remove…' });
  await fireEvent.click(remove);
  expect(screen.getByText('topic · abc123')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.keyDown(window, { key: 'Escape' });
  expect(document.activeElement?.getAttribute('title')).toBe('Review removal of /projects/linked');
  expect(writes()).toHaveLength(0);
  await fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Remove worktree' }));
  await screen.findByText('replacement');
  expect(screen.getByRole('alert').textContent).toContain('worktree changed');
  expect(screen.getByRole('alert').textContent).toContain('topic at /projects/linked');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh worktrees' }));
  expect(writes()).toEqual([{ op: 'remove', head: 'abc123', currentRef: 'refs/heads/topic', body: '/projects/linked', confirm: '/projects/linked' }]);
  expect(screen.queryByRole('button', { name: 'Remove worktree' })).toBeNull();
});

it('returns a refused removal to Open on the matching checkout and preserves the filter', async () => {
  const { request, oncheckout } = showWorktrees();
  const search = screen.getByLabelText('Find worktrees') as HTMLInputElement;
  await fireEvent.input(search, { target: { value: 'topic' } });
  await fireEvent.click(await screen.findByRole('button', { name: 'Remove…' }));
  request.mockResolvedValueOnce(new Response('The worktree has local edits.', { status: 400 }));
  await fireEvent.click(screen.getByRole('button', { name: 'Remove worktree' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('topic at /projects/linked');
  expect(alert.textContent).toContain('local edits');
  expect(search.value).toBe('topic');
  expect(document.activeElement).toBe(screen.getByTitle('Open /projects/linked'));
  expect(oncheckout).not.toHaveBeenCalled();
});

it.each(['unknown result', 'unavailable list'])('offers refresh instead of assuming the worktree survived an %s', async scenario => {
  const { request } = showWorktrees();
  await fireEvent.click(await screen.findByRole('button', { name: 'Remove…' }));
  if (scenario === 'unknown result') request.mockResolvedValueOnce(new Response(null, { status: 204 }));
  else request.mockResolvedValueOnce(new Response('Local edits.', { status: 400 }))
    .mockRejectedValueOnce(new Error('List unavailable.'));
  await fireEvent.click(screen.getByRole('button', { name: 'Remove worktree' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('topic at /projects/linked');
  expect(alert.textContent).toContain(scenario === 'unknown result' ? 'not confirmed' : 'List unavailable.');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh worktrees' }));
});

it('validates even a previously saved checkout and does not navigate after leaving the panel', async () => {
  const { oncheckout } = showWorktrees();
  const entry = await screen.findByText('/projects/linked');
  const open = within(entry.closest('section')!).getByRole('button', { name: 'Open' });
  let resolve!: (value: { id: string }) => void;
  const add = vi.spyOn(workspaceStore, 'action').mockImplementation(() => new Promise(done => { resolve = done; }));
  await fireEvent.click(open);
  expect(add).toHaveBeenCalledWith('add', '/projects/linked', {worktreeOf: 'source', currentRef: 'refs/heads/topic', head: 'abc123'});
  cleanup();
  resolve({id: 'linked'});
  await Promise.resolve();
  expect(oncheckout).not.toHaveBeenCalled();
});

it('offers refresh after a stale open, then returns to the filtered list', async () => {
  const { oncheckout } = showWorktrees();
  vi.spyOn(workspaceStore, 'action').mockRejectedValue(new Error('The worktree changed.'));
  const open = await screen.findByTitle('Open /projects/linked');
  const search = screen.getByLabelText('Find worktrees');
  await fireEvent.input(search, { target: { value: 'linked' } });
  search.blur();
  await fireEvent.click(open);
  const refresh = screen.getByRole('button', { name: 'Refresh worktrees' });
  await waitFor(() => expect(document.activeElement).toBe(refresh));
  expect(oncheckout).not.toHaveBeenCalled();
  refresh.blur();
  await fireEvent.click(refresh);
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect((search as HTMLInputElement).value).toBe('linked');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('returns to the entered path after a rejected add without stealing focus from another control', async () => {
  const { request } = showWorktrees();
  await screen.findByText('/projects/linked');
  const path = screen.getByLabelText('New worktree path') as HTMLInputElement;
  const search = screen.getByLabelText('Find worktrees');
  await fireEvent.input(screen.getByLabelText('Find branch'), { target: { value: 'available' } });
  await fireEvent.input(path, { target: { value: '/taken' } });
  search.blur();
  request.mockResolvedValueOnce(new Response('Already exists', { status: 400 }));
  await fireEvent.submit(document.getElementById('add-worktree')!);
  await waitFor(() => expect(document.activeElement).toBe(path));
  expect(path.value).toBe('/taken');
  search.focus();
  request.mockResolvedValueOnce(new Response('Try again', { status: 400 }));
  await fireEvent.submit(document.getElementById('add-worktree')!);
  await screen.findByText('Try again');
  expect(document.activeElement).toBe(search);
});

it.each([
  ['add', 'success', 'Worktree added', ''],
  ['remove', 'success', 'Worktree removed', ''],
  ['remove', 'warning', 'Worktree removed', 'Workspace list could not be saved.'],
  ['remove', 'error', 'Worktree removal failed', 'The worktree has local edits.'],
  ['add', 'error', 'Worktree creation not confirmed', 'Refresh Worktrees before retrying.'],
] as const)('reports a delayed %s result (%s) from its original checkout without disturbing the new one', async (op, tone, message, detail) => {
  const { request, oncheckout } = showWorktrees();
  const notify = vi.spyOn(toasts, 'notify').mockReturnValue(1);
  const workspace = vi.spyOn(workspaceStore, 'load').mockResolvedValue();
  const target = op === 'add' ? '/new' : '/projects/linked';
  await screen.findByText('/projects/linked');
  let finish!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  if (op === 'add') {
    await fireEvent.input(screen.getByLabelText('Find branch'), { target: { value: 'available' } });
    await fireEvent.input(screen.getByLabelText('New worktree path'), { target: { value: target } });
    await fireEvent.submit(document.getElementById('add-worktree')!);
  } else {
    await fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Remove worktree' }));
  }
  cleanup();
  checkoutStore.id = 'next';
  const draft = document.body.appendChild(document.createElement('textarea'));
  draft.value = 'Other work';
  draft.focus();
  draft.setSelectionRange(1, 4);
  try {
    if (tone !== 'error') finish(Response.json({ path: target, workspaceWarning: detail }));
    else if (op === 'add') finish(new Response(null, { status: 204 }));
    else finish(new Response(detail, { status: 400 }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(message, tone, expect.stringContaining(detail)));
    expect(notify.mock.calls[0][2]).toContain(target + ' · From /atlas');
    expect(workspace).toHaveBeenCalledTimes(op === 'remove' && tone !== 'error' ? 1 : 0);
    expect(checkoutStore.refresh).not.toHaveBeenCalled();
    expect(oncheckout).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(draft);
    expect([draft.value, draft.selectionStart, draft.selectionEnd]).toEqual(['Other work', 1, 4]);
  } finally { draft.remove(); }
});
