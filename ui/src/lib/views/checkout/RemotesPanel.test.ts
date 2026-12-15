import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../../stores/checkout.svelte';
import { BranchworkClient } from '../../api/client';
import { router } from '../../stores/router.svelte';
import { tracking } from '../../stores/tracking.svelte';
import { toasts } from '../../stores/toast.svelte';
import type { NetworkReview, NetworkSettings } from '../../types/git';
import StaleTrackingModal from '../../modals/StaleTrackingModal.svelte';
import RemotesPanel from './RemotesPanel.svelte';
import DivergencePanel from './DivergencePanel.svelte';

const main = 'refs/heads/main';
const origin = 'refs/remotes/origin/main';
const api = BranchworkClient.prototype;
const settings = (): NetworkSettings => ({
  ticket: 'checked', head: main,
  localBranches: [{ ref: main, name: 'main', upstream: '', missingUpstream: false }],
  remoteBranches: [],
  remotes: [
    { name: 'fork', fetch: ['/fork'], push: ['/fork'] },
    { name: 'origin', fetch: ['/fetch'], push: ['/push'] },
  ],
});

beforeEach(() => {
  checkoutStore.id = 'remotes';
  checkoutStore.status = { root: '/local', repo: 'demo', head: 'abc', currentRef: main,
    branch: 'main', trackedChanges: false, changedCount: 0, stagedCount: 0 };
  vi.spyOn(checkoutStore, 'refresh').mockResolvedValue();
  vi.spyOn(api, 'networkProgress').mockResolvedValue(null);
});
afterEach(async () => {
  cleanup();
  for (const item of toasts.items) toasts.dismiss(item.id);
  checkoutStore.dispose();
  await tracking.load('');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function delayedWrite() {
  let finish!: (value: unknown) => void;
  const response = new Promise(resolve => { finish = resolve; });
  vi.spyOn(api, 'network').mockReturnValue(response);
  return finish;
}

it.each([
  [{ ok: true, tracked: true }, 'success', 'Published origin/main and set it as the upstream.'],
  [{ ok: true, tracked: false }, 'warning', 'Published origin/main, but the upstream was not set.'],
  [{ ok: false, existing: true }, 'warning', 'origin/main already exists.'],
  [{ ok: false }, 'error', 'Publishing origin/main was not confirmed.'],
  [new Error('Connection interrupted'), 'error', 'Publishing origin/main was not confirmed.']
] as const)('reports a late publication result for the original checkout without touching a new remote draft (%j)', async (reply, tone, message) => {
  vi.spyOn(api, 'networkSettings').mockResolvedValue(settings());
  const finish = delayedWrite();
  const first = render(RemotesPanel, { onstale: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Publish branch' }));
  first.unmount();
  checkoutStore.id = 'different';
  checkoutStore.status!.root = '/other';
  render(RemotesPanel, { onstale: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Edit URL…' }));
  const draft = screen.getByLabelText<HTMLInputElement>('Git URL or local path');
  await fireEvent.input(draft, { target: { value: '/new-address' } });
  finish(reply instanceof Error ? Promise.reject(reply) : reply);
  await waitFor(() => expect(toasts.items).toHaveLength(1));
  expect(toasts.items[0]).toMatchObject({ tone, message: expect.stringContaining(message), detail: expect.stringContaining('/local') });
  if (reply instanceof Error) expect(toasts.items[0].detail).toContain(reply.message);
  expect(checkoutStore.refresh).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(draft);
  expect(draft.value).toBe('/new-address');
});

it.each([
  ['Fetch branches', 'Fetched branches from origin.'],
  ['Save remote', 'Saved origin.'],
  ['Set upstream', 'main now tracks origin/main.']
])('reports %s after leaving Remotes in the same checkout', async (action, message) => {
  vi.spyOn(api, 'networkSettings').mockResolvedValue({ ...settings(), remoteBranches: [origin] });
  const finish = delayedWrite();
  const first = render(RemotesPanel, { onstale: vi.fn() });
  if (action === 'Save remote') {
    await fireEvent.click(await screen.findByRole('button', { name: 'Edit URL…' }));
    await fireEvent.input(screen.getByLabelText('Git URL or local path'), { target: { value: '/new' } });
  }
  await fireEvent.click(await screen.findByRole('button', { name: action }));
  first.unmount();
  finish({ ok: true });
  await waitFor(() => expect(toasts.items[0]).toMatchObject({ tone: 'success', message, detail: '/local' }));
  expect(checkoutStore.refresh).toHaveBeenCalledWith(true);
});

it('reports a failed save without moving focus out of an open checkout switcher', async () => {
  vi.spyOn(api, 'networkSettings').mockResolvedValue(settings());
  const finish = delayedWrite();
  render(RemotesPanel, { onstale: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Edit URL…' }));
  const address = screen.getByLabelText<HTMLInputElement>('Git URL or local path');
  await fireEvent.input(address, { target: { value: '/new' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Save remote' }));
  const search = document.body.appendChild(document.createElement('input'));
  try {
    search.focus();
    finish(Promise.reject(new Error('Settings changed')));
    await screen.findByText(/Could not save origin. Settings changed/);
    expect(toasts.items[0]).toMatchObject({ tone: 'error', message: 'Could not save origin.', detail: '/local — Settings changed' });
    expect(document.activeElement).toBe(search);
    expect(address.value).toBe('/new');
  } finally {
    search.remove();
  }
});

it('shows both endpoints and retires Publish while editing the URL or after a branch switch', async () => {
  vi.spyOn(api, 'networkSettings').mockResolvedValue(settings());
  const write = vi.spyOn(api, 'network');
  render(RemotesPanel, { onstale: vi.fn() });
  await screen.findByText('/push');
  expect(document.activeElement).toBe(screen.getByLabelText('Remote'));
  expect(screen.getByText('/fetch')).toBeTruthy();
  expect(screen.getByText('origin/main')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Edit URL…' }));
  expect(document.activeElement).toBe(screen.getByLabelText('Git URL or local path'));
  expect(screen.queryByText('Publish branch')).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByText('Publish branch')).toBeTruthy();
  checkoutStore.status!.currentRef = 'refs/heads/new';
  await screen.findByText(/The checkout changed/);
  expect(screen.queryByText('Publish branch')).toBeNull();
  expect(write).not.toHaveBeenCalled();
});

it('distinguishes an existing remote branch and offers explicit upstream setup after fetch', async () => {
  const updated = { ...settings(), remoteBranches: [origin] };
  vi.spyOn(api, 'networkSettings').mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings()).mockResolvedValue(updated);
  const request = vi.spyOn(api, 'network').mockResolvedValueOnce({ ok: false, existing: true }).mockResolvedValue({ ok: true });
  render(RemotesPanel, { onstale: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Publish branch' }));
  const warning = await screen.findByText(/origin\/main already exists/);
  expect(document.activeElement?.contains(warning)).toBe(true);
  expect(screen.queryByText(/Published origin/)).toBeNull();
  expect(screen.queryByText('Publish branch')).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Fetch branches' }));
  await fireEvent.click(await screen.findByRole('button', { name: 'Set upstream' }));
  expect(request).toHaveBeenLastCalledWith({ op: 'set-upstream', ref: main, ticket: 'checked' }, origin);
});

it('reports a successful publication even when local tracking could not be configured', async () => {
  vi.spyOn(api, 'networkSettings').mockResolvedValue(settings());
  vi.spyOn(api, 'network').mockResolvedValue({ ok: true, tracked: false });
  render(RemotesPanel, { onstale: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Publish branch' }));
  await screen.findByText(/Published origin\/main, but the upstream was not set/);
  expect(screen.queryByText('Publish branch')).toBeNull();
});

it('records a fetch only for the reviewed upstream, and suppresses multi-URL publishing', async () => {
  const config = settings();
  config.remotes[1].push.push('/second');
  vi.spyOn(api, 'networkSettings').mockResolvedValue(config);
  vi.spyOn(api, 'networkReview').mockResolvedValue({ current: true, fetch: true, fetchIdentity: 'endpoint',
    remote: 'origin', branch: 'main', oid: 'abc' } as NetworkReview);
  await tracking.load('remotes', main, 'abc');
  vi.spyOn(api, 'network').mockResolvedValue({ ok: true });
  render(RemotesPanel, { onstale: vi.fn() });
  await screen.findByText(/origin has 2 push URLs/);
  expect(screen.queryByText('Publish branch')).toBeNull();
  const remote = screen.getByRole('combobox', { name: 'Remote' });
  await fireEvent.change(remote, { target: { value: 'fork' } });
  await fireEvent.click(screen.getByText('Fetch branches'));
  await screen.findByText('Fetched branches from fork.');
  expect(tracking.fetched).toBeUndefined();
  await fireEvent.change(remote, { target: { value: 'origin' } });
  await fireEvent.click(screen.getByText('Fetch branches'));
  await screen.findByText('Fetched branches from origin.');
  expect(tracking.fetched).toBeGreaterThan(0);
});

it('removes only visible stale refs and refreshes the upstream picker after pruning', async () => {
  const refs = Array.from({ length: 9 }, (_, index) => ({ ref: origin + index, trackedBy: [], oid: 'abc' }));
  const config = { ...settings(), remoteBranches: refs.map(item => item.ref) };
  vi.spyOn(api, 'networkSettings').mockResolvedValueOnce(config).mockResolvedValue(settings());
  const request = vi.fn(async (_path: string, init: RequestInit) => init.method === 'POST'
    ? Response.json({ deleted: [origin + 1] }) : Response.json({ refs, ticket: 'review', remote: 'origin' }));
  vi.stubGlobal('fetch', request);
  render(RemotesPanel, { onstale: vi.fn() });
  await screen.findByRole('option', { name: 'origin/main1' });
  render(StaleTrackingModal, { open: true, initialRemote: 'origin' });
  await fireEvent.click(await screen.findByRole('checkbox', { name: 'origin/main0' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'origin/main1' }));
  await fireEvent.input(screen.getByLabelText('Find stale tracking branches'), { target: { value: 'main1' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Remove 1 reference' }));
  await screen.findByText(/Removed 1 tracking/);
  expect(request.mock.calls.find(([, init]) => init.method === 'POST')?.[1].body).toBe(origin + 1);
  await waitFor(() => expect(screen.queryByRole('option', { name: 'origin/main1' })).toBeNull());
});

it('drops stale divergence results when switching branches at the same tip', async () => {
  let resolve!: (reply: Response) => void;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (checkoutStore.status?.currentRef === main) return new Promise<Response>(done => resolve = done);
    const params = new URL(path, location.href).searchParams;
    if (params.get('mode') === 'summary') return Response.json({ from: 'abc', to: 'def',
      fromLabel: 'other', toLabel: params.get('ref') || 'origin/other', leftCount: 0, rightCount: 1, pageSize: 50 });
    return Response.json({ rows: [{ id: 'def', subject: 'New target' }], nextOffset: null });
  }));
  render(DivergencePanel, { initialSide: 'right', oncommit: vi.fn(), onsync: vi.fn(), onsettings: vi.fn() });
  const sync = screen.getByRole('button', { name: 'Sync…' });
  sync.focus();
  expect(document.activeElement).toBe(sync);
  checkoutStore.status!.currentRef = 'refs/heads/other';
  await screen.findByText('New target');
  expect(document.activeElement).toBe(sync);
  resolve(Response.json({ fromLabel: 'main', toLabel: 'origin/main' }));
  const input = screen.getByLabelText('Compare current branch with');
  await fireEvent.input(input, { target: { value: 'feature' } });
  await fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Only on feature');
  expect(screen.queryByText('Only on main')).toBeNull();
  expect(screen.getByText('Sync upstream…')).toBeTruthy();
});

it('preserves hidden checks, locks the pending prune and retires the receipt on a failed retry', async () => {
  const refs = Array.from({ length: 10 }, (_, index) => ({ ref: origin + index, trackedBy: [], oid: 'abc' }));
  let finish!: (reply: Response) => void;
  const pending = new Promise<Response>(resolve => finish = resolve);
  let removed = false;
  const request = vi.fn(async (_path: string, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json({ refs: removed ? refs.slice(1) : refs, ticket: 'review', remote: 'origin' });
    if (removed) return new Response('Tracking reference changed.', { status: 409 });
    removed = true;
    return pending;
  });
  vi.stubGlobal('fetch', request);
  render(StaleTrackingModal, { open: true, initialRemote: 'origin' });
  const search = () => screen.getByLabelText('Find stale tracking branches');
  const filter = (value: string) => fireEvent.input(search(), { target: { value } });
  const remove = () => {
    const button = screen.getByRole('button', { name: 'Remove 1 reference' });
    button.focus();
    return fireEvent.click(button);
  };
  await fireEvent.click(await screen.findByRole('checkbox', { name: 'origin/main1' }));
  await filter('main0');
  await fireEvent.click(screen.getByRole('checkbox', { name: 'origin/main0' }));
  await filter('');
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'origin/main1' }).checked).toBe(true);
  await filter('main0');
  await remove();
  expect(search().matches(':disabled')).toBe(true);
  await fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Deselect hidden' }).disabled).toBe(true);
  finish(Response.json({ deleted: [origin + 0] }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Close').closest('button')));
  await screen.findByText(/Removed 1 tracking/);
  await fireEvent.click(screen.getByRole('checkbox', { name: 'origin/main1' }));
  await remove();
  await screen.findByText('Tracking reference changed.');
  expect(screen.queryByText(/Removed 1 tracking/)).toBeNull();
  const retry = screen.getByRole('button', { name: 'Check remote again' });
  expect(document.activeElement).toBe(retry);
  await fireEvent.click(retry);
  await waitFor(() => expect(document.activeElement).toBe(search()));
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'origin/main1' }).checked).toBe(false);
});

it('preselects the requested upstream branch and never falls back to HEAD if it disappears', async () => {
  const ref = 'refs/heads/feature';
  const snapshot = settings();
  snapshot.localBranches.push({ ref, name: 'feature', upstream: '', missingUpstream: false });
  vi.spyOn(api, 'networkSettings').mockResolvedValueOnce(snapshot).mockResolvedValue(settings());
  const previous = router.route;
  try {
    router.route = { page: 'checkout', checkoutId: 'remotes', initialView: 'remotes', upstreamRef: ref };
    render(RemotesPanel, { onstale: vi.fn() });
    const branch = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Local branch' });
    expect(branch.value).toBe(ref);
    await fireEvent.click(screen.getByRole('button', { name: 'Review current settings' }));
    await screen.findByText(/selected branch is no longer available/);
    expect(branch.value).toBe('');
  } finally {
    router.route = previous;
  }
});
