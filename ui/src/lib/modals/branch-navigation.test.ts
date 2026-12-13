import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../stores/checkout.svelte';
import { router } from '../stores/router.svelte';
import { preferences } from '../stores/preferences.svelte';
import { rememberLog, savedLog } from '../stores/historySession';
import { branchSidebarSettings, updateBranchSidebar } from '../views/checkout/branchSidebar.svelte';
import BranchPickerModal from './BranchPickerModal.svelte';
import BranchCleanupModal from './BranchCleanupModal.svelte';
import StaleTrackingModal from './StaleTrackingModal.svelte';
import CreateBranchModal from './CreateBranchModal.svelte';
import GitOperationModal from './GitOperationModal.svelte';

beforeEach(() => {
  checkoutStore.id = 'branch-nav';
  checkoutStore.status = {
    root: '/repo', repo: 'demo', branch: 'main', head: 'tip', currentRef: 'refs/heads/main',
    trackedChanges: false, changedCount: 0, stagedCount: 0,
  };
  checkoutStore.action = { branches: ['main', 'repair', 'repair-next'].map(branch => ({
    name: branch, branch, ref: 'refs/heads/' + branch, kind: 'local', oid: 'tip',
  })) };
});
afterEach(() => {
  cleanup();
  checkoutStore.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('moves the draft, cursor, favorite and history scope only after Git confirms a rename', async () => {
  const id = checkoutStore.id;
  const old = 'refs/heads/main';
  const next = 'refs/heads/trails';
  preferences.rememberBranch(id, 'main', old);
  preferences.setDraft(id, 'Unfinished wording');
  preferences.rememberCheckout(id, { draftCursor: [3, 8] });
  updateBranchSidebar(id, { favorites: [old], recent: [old, 'refs/heads/other'] });
  const otherKey = preferences.draftKey(id, next);
  preferences.setDraft(otherKey, 'Prior draft');
  rememberLog(id, { filters: { branch: 'main', q: 'text' }, page: 1, scrollTop: 80, scrollLeft: 0, commitId: 'selected' });
  const refresh = vi.spyOn(checkoutStore, 'refreshAfterRename').mockResolvedValue();
  let attempts = 0;
  vi.spyOn(checkoutStore, 'refreshAfterOperation').mockResolvedValue();
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const op = new URL(path, location.href).searchParams.get('op');
    if (op === 'state') return Response.json({ head: 'tip', currentRef: old, operation: '' });
    if (op === 'resolve') return Response.json({ oid: 'tip', message: 'selected commit' });
    return ++attempts === 1 ? new Response('Branch is locked.', { status: 409 }) : Response.json({ ok: true });
  }));
  render(GitOperationModal, { props: { open: true, operation: 'rename', target: old, title: 'Rename' } });
  const input = screen.getByLabelText<HTMLInputElement>('New branch name');
  await screen.findByText('Renames main');
  expect(input.value).toBe('main');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Rename' }).disabled).toBe(true);
  await fireEvent.input(input, { target: { value: 'trails' } });
  expect(screen.getByText(/An earlier draft/)).toBeTruthy();
  await fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Branch is locked.');
  expect(preferences.drafts[id]).toBe('Unfinished wording');
  expect(branchSidebarSettings(id).favorites).toEqual([old]);
  expect(savedLog(id)?.filters.branch).toBe('main');
  await fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(refresh).toHaveBeenCalledWith(id, 'main', 'trails'));
  expect(preferences.drafts[id]).toBe('Prior draft');
  expect(preferences.drafts[otherKey]).toBe('Unfinished wording');
  expect(preferences.checkoutState[otherKey]).toMatchObject({ draftCursor: [3, 8] });
  expect(branchSidebarSettings(id)).toMatchObject({ favorites: [next], recent: [next, 'refs/heads/other'] });
  expect(savedLog(id)).toMatchObject({ filters: { branch: 'trails', q: 'text' }, scrollTop: 80, commitId: 'selected' });
});

it('navigates the local list and never silently switches a prefix match for an occupied branch', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ branch: 'repair', path: '/repair' }])));
  const switching = vi.spyOn(checkoutStore, 'switchBranch').mockResolvedValue();
  const route = vi.spyOn(router, 'checkout').mockImplementation(() => {});
  render(BranchPickerModal, { open: true, onaction: vi.fn() });
  const occupied = await screen.findByRole('button', { name: 'repair In Worktrees…' });
  const input = screen.getByLabelText('Find branch');
  await fireEvent.input(input, { target: { value: 'repair' } });
  await fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(occupied);
  await fireEvent.keyDown(occupied, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(input);
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(route).toHaveBeenCalledWith('branch-nav', 'worktrees');
  expect(switching).not.toHaveBeenCalled();
});

it('submits the exact branch on Enter and returns focus after a refused switch', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
  const switching = vi.spyOn(checkoutStore, 'switchBranch').mockRejectedValue(new Error('The selected revision moved.'));
  render(BranchPickerModal, { open: true, onaction: vi.fn() });
  const input = screen.getByLabelText('Find branch');
  await fireEvent.input(input, { target: { value: 'repair' } });
  await fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('The selected revision moved.');
  expect(switching).toHaveBeenCalledWith('repair');
  expect(screen.getByRole('button', { name: 'repair tip' })).toBeTruthy();
  expect(document.activeElement).toBe(input);
});

it('creates a branch at detached HEAD without changing the starting commit on retry', async () => {
  checkoutStore.status!.currentRef = '';
  const request = vi.fn(async () => new Response('That name already exists.', { status: 400 }));
  vi.stubGlobal('fetch', request);
  render(CreateBranchModal, { open: true });
  const input = screen.getByLabelText('Branch name');
  await fireEvent.input(input, { target: { value: 'main' } });
  await fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('That name already exists.');
  expect(document.activeElement).toBe(input);
  expect(request).toHaveBeenCalledWith(expect.stringContaining('at=tip'), expect.objectContaining({ body: 'main' }));
  expect(request).toHaveBeenCalledWith(expect.stringContaining('head=tip&currentRef='), expect.anything());
});

it('offers a first commit instead of a disabled branch form before HEAD exists', async () => {
  checkoutStore.status!.head = '';
  checkoutStore.action = { branches: [] };
  const route = vi.spyOn(router, 'checkout').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
  const form = render(CreateBranchModal, { open: true });
  expect(screen.queryByLabelText('Branch name')).toBeNull();
  expect(screen.getByText(/Create the first commit/)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Open Local Changes' }));
  expect(route).toHaveBeenCalledWith('branch-nav', 'changes');
  form.unmount();
  render(BranchPickerModal, { open: true, onaction: vi.fn() });
  expect(screen.getByText(/No local branches yet/)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Open Local Changes' }));
  expect(route).toHaveBeenCalledTimes(2);
});

it('keeps a typed name and explicitly reviews a changed checkout before creating and switching', async () => {
  const request = vi.fn(async (_url: string) => new Response('The checkout changed.', { status: 412 }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(checkoutStore, 'refresh').mockImplementation(async () => {
    checkoutStore.status!.head = 'updated';
    checkoutStore.status!.currentRef = 'refs/heads/repair';
  });
  render(CreateBranchModal, { open: true });
  const input = screen.getByLabelText<HTMLInputElement>('Branch name');
  await fireEvent.input(input, { target: { value: 'feature' } });
  await fireEvent.keyDown(input, { key: 'Enter' });
  const review = await screen.findByRole('button', { name: 'Review again' });
  expect(document.activeElement).toBe(review);
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(request).toHaveBeenCalledTimes(1);
  await fireEvent.click(review);
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect(screen.getByText('demo · repair · updated')).toBeTruthy();
  expect(input.value).toBe('feature');
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(request.mock.calls[1][0]).toContain('at=updated&switch=1&head=updated&currentRef=refs%2Fheads%2Frepair');
});

it('checks the original branch and selected target even when the checkout has no commits', async () => {
  checkoutStore.status!.head = '';
  const request = vi.fn(async (_url: string) => new Response('The selected revision moved.', { status: 400 }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(checkoutStore, 'refresh').mockResolvedValue();
  await expect(checkoutStore.switchBranch('repair')).rejects.toThrow('The selected revision moved.');
  expect(request.mock.calls[0][0]).toContain('op=switch&ref=refs%2Fheads%2Frepair&oid=tip&head=&currentRef=refs%2Fheads%2Fmain');
});

it('requires a new cleanup selection after the reviewed branch moved', async () => {
  const request = vi.fn(async (_path: string, init: RequestInit) => {
    if (init?.method === 'POST') return new Response('Target moved.', { status: 409 });
    return Response.json({ head: 'tip', currentRef: 'refs/heads/main', branches: [
      { ref: 'refs/heads/old', name: 'old', oid: 'old-tip', subject: 'finished' },
    ] });
  });
  vi.stubGlobal('fetch', request);
  render(BranchCleanupModal, { open: true });
  await fireEvent.click(await screen.findByRole('checkbox'));
  await fireEvent.click(screen.getByRole('button', { name: 'Review deletion (1)' }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Delete 1 branch' }));
  const refresh = await screen.findByRole('button', { name: 'Refresh branches' });
  expect(document.activeElement).toBe(refresh);
  expect(screen.queryByRole('button', { name: 'Delete 1 branch' })).toBeNull();
  await fireEvent.click(refresh);
  expect((await screen.findByRole<HTMLInputElement>('checkbox')).checked).toBe(false);
});

it('refocuses a rejected tag name without changing the chosen revision', async () => {
  vi.spyOn(checkoutStore, 'refreshAfterOperation').mockResolvedValue();
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const op = new URL(path, location.href).searchParams.get('op');
    if (op === 'state') return Response.json({ head: 'tip', currentRef: 'refs/heads/main', operation: '' });
    if (op === 'resolve') return Response.json({ oid: 'tip', message: 'selected commit' });
    return new Response('Tag already exists.', { status: 400 });
  }));
  render(GitOperationModal, { props: { open: true, operation: 'tag', title: 'Tag', target: 'tip' } });
  const input = screen.getByLabelText('Tag name');
  await fireEvent.input(input, { target: { value: 'v1' } });
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Tag' });
  await waitFor(() => expect(submit.disabled).toBe(false));
  submit.focus();
  await fireEvent.click(submit);
  await screen.findByText('Tag already exists.');
  expect(document.activeElement).toBe(input);
  expect(screen.getByLabelText<HTMLInputElement>('Revision or branch').value).toBe('tip');
});

it('keeps checked branches across searches and reviews the exact set before deleting', async () => {
  const branches = ['oak', 'elm', 'pine'].map(name => ({ ref: 'refs/heads/' + name, name, oid: name + '-tip' }));
  const request = vi.fn(async (_path: string, init: RequestInit) => init?.method === 'POST'
    ? Response.json({ deleted: branches.slice(0, 2).map(branch => branch.ref), failed: [] })
    : Response.json({ head: 'tip', currentRef: 'refs/heads/main', branches }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(checkoutStore, 'refreshAfterOperation').mockResolvedValue();
  render(BranchCleanupModal, { open: true });
  const filter = (value: string) => fireEvent.input(screen.getByLabelText('Find branches to clean up'), { target: { value } });
  await filter('oak');
  await fireEvent.click(await screen.findByRole('checkbox', { name: 'oak' }));
  await filter('elm');
  await fireEvent.click(screen.getByRole('checkbox', { name: 'elm' }));
  expect(screen.getByText(/Review includes 1 hidden branch/)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Review deletion (2)' }));
  expect(screen.getAllByRole('listitem').map(row => row.querySelector('strong')?.textContent)).toEqual(['oak', 'elm']);
  await fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review deletion (2)' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Deselect hidden' }));
  expect(document.activeElement).toBe(screen.getByLabelText('Find branches to clean up'));
  await filter('');
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'elm' }).checked).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'oak' }).checked).toBe(false);
  await fireEvent.click(screen.getByRole('checkbox', { name: 'oak' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Review deletion (2)' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Delete 2 branches' }));
  expect(request.mock.calls.find(([, init]) => init?.method === 'POST')?.[1].body)
    .toBe(['refs/heads/oak', 'oak-tip', 'refs/heads/elm', 'elm-tip'].join('\0'));
});

it('counts hidden merged branches toward the 25-branch limit until deselected', async () => {
  const branches = Array.from({ length: 26 }, (_, i) => ({ name: 'topic-' + i, ref: 'refs/heads/topic-' + i, oid: 'tip' }));
  vi.stubGlobal('fetch', async () => Response.json({ branches, currentRef: 'refs/heads/main', head: 'tip' }));
  render(BranchCleanupModal, { open: true });
  for (const box of (await screen.findAllByRole('checkbox')).slice(0, 25)) await fireEvent.click(box);
  await fireEvent.input(screen.getByLabelText('Find branches to clean up'), { target: { value: 'topic-25' } });
  expect(screen.getByRole<HTMLInputElement>('checkbox').disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Review deletion (25)' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Deselect hidden' }));
  expect(screen.getByRole<HTMLInputElement>('checkbox').disabled).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Review deletion (0)' }).disabled).toBe(true);
});

it.each(['merged', 'tracking'])('allows Escape on %s reads and never focuses a replacement dialog after dismissal', async kind => {
  const open = () => kind === 'merged'
    ? render(BranchCleanupModal, { open: true })
    : render(StaleTrackingModal, { open: true, initialRemote: 'origin' });
  const snapshot = { currentRef: 'refs/heads/main', branches: [], refs: [], remote: 'origin' };
  let finish!: (reply: Response) => void;
  const pending = () => new Promise<Response>(resolve => finish = resolve);
  vi.stubGlobal('fetch', vi.fn()
    .mockImplementationOnce(pending)
    .mockImplementationOnce(async () => Response.json(snapshot))
    .mockImplementationOnce(pending)
    .mockImplementationOnce(async () => Response.json(snapshot)));
  open();
  await fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  finish(Response.json(snapshot));
  open();
  const refresh = screen.getByRole<HTMLButtonElement>('button', { name: kind === 'merged' ? 'Refresh' : 'Check remote again' });
  await waitFor(() => expect(refresh.disabled).toBe(false));
  await fireEvent.click(refresh);
  await fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  open();
  const replacement = screen.getByRole<HTMLButtonElement>('button', { name: kind === 'merged' ? 'Refresh' : 'Check remote again' });
  await waitFor(() => expect(replacement.disabled).toBe(false));
  replacement.focus();
  finish(Response.json(snapshot));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(document.activeElement).toBe(replacement);
});
