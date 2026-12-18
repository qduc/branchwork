import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore as store } from '../../stores/checkout.svelte';
import { tracking, fetchAge } from '../../stores/tracking.svelte';
import { BranchworkClient } from '../../api/client';
import type { NetworkReview } from '../../types/git';
import StatusBar from './StatusBar.svelte';

const review = { fetch: true, current: true, oid: 'abc', head: 'refs/heads/main@abc', ticket: 'ticket',
  fetchIdentity: 'origin-id', remote: 'origin', branch: 'main', counts: { ahead: 2, behind: 1 } } as NetworkReview;
const api = BranchworkClient.prototype;
afterEach(async () => {
  cleanup();
  store.id = '';
  store.status = null;
  await tracking.load('');
  localStorage.clear();
  vi.restoreAllMocks();
});

it('fetches once when opening a checkout and routes each indicator to the relevant review', async () => {
  const network = vi.spyOn(api, 'network').mockResolvedValue({ ok: true });
  vi.spyOn(api, 'networkReview').mockResolvedValue(review);
  vi.spyOn(store, 'refreshAfterOperation').mockResolvedValue(undefined);
  vi.spyOn(api, 'networkProgress').mockResolvedValue(null);
  const onaction = vi.fn(), onchanges = vi.fn();
  store.id = 'repo';
  store.status = { currentRef: 'refs/heads/main', branch: 'main', head: 'abc', root: '/', repo: 'demo',
    changedCount: 2, stagedCount: 1, trackedChanges: true };
  render(StatusBar, { onaction, onchanges });
  await fireEvent.click(await screen.findByRole('button', { name: '2 outgoing commits' }));
  await fireEvent.click(screen.getByRole('button', { name: '1 incoming commits' }));
  expect(onaction.mock.calls.flat()).toEqual(['network:outgoing', 'network:incoming']);
  await fireEvent.click(screen.getByText('1 staged'));
  expect(onchanges).toHaveBeenCalledWith(true);
  await waitFor(() => expect(network).toHaveBeenCalledTimes(1));
  expect(network).toHaveBeenCalledWith(expect.objectContaining({ op: 'fetch', ticket: 'ticket', ref: 'refs/heads/main' }), '');
  await tracking.fetch(true);
  expect(network).toHaveBeenCalledTimes(1);
  await fireEvent.click(await screen.findByText('Fetched just now'));
  await waitFor(() => expect(screen.getByText('Fetched just now')).toBeTruthy());
  expect(network).toHaveBeenCalledTimes(2);
});

it('starts the new checkout fetch while an earlier checkout fetch is still running', async () => {
  let finishFirst!: (result: { ok: boolean }) => void;
  let finishSecond!: (result: { ok: boolean }) => void;
  const network = vi.spyOn(api, 'network')
    .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; }));
  vi.spyOn(api, 'networkReview').mockResolvedValue(review);
  vi.spyOn(api, 'networkProgress').mockResolvedValue(null);
  const refresh = vi.spyOn(store, 'refreshAfterOperation').mockResolvedValue(undefined);
  store.id = 'one';
  store.status = { currentRef: 'refs/heads/main', branch: 'main', head: 'abc', root: '/', repo: 'one',
    changedCount: 0, stagedCount: 0, trackedChanges: false };
  render(StatusBar, { onaction: vi.fn(), onchanges: vi.fn() });
  await waitFor(() => expect(network).toHaveBeenCalledTimes(1));

  store.id = 'two';
  store.status = { currentRef: 'refs/heads/main', branch: 'main', head: 'abc', root: '/', repo: 'two',
    changedCount: 0, stagedCount: 0, trackedChanges: false };
  await waitFor(() => expect(network).toHaveBeenCalledTimes(2));

  finishFirst({ ok: true });
  finishSecond({ ok: true });
  await waitFor(() => expect(refresh).toHaveBeenCalledWith('two', false));
  expect(refresh).not.toHaveBeenCalledWith('one', false);
});

it('scopes background fetch to the configured endpoint and refuses unsupported intervals', async () => {
  const read = vi.spyOn(api, 'networkReview').mockResolvedValue(review);
  await tracking.load('repo', 'refs/heads/main', 'abc');
  tracking.schedule(1);
  expect(tracking.interval).toBe(0);
  tracking.schedule(15);
  await tracking.load('repo', 'refs/heads/main', 'abc');
  expect(tracking.interval).toBe(15);
  read.mockResolvedValue({ ...review, fetchIdentity: 'new-endpoint' });
  await tracking.load('repo', 'refs/heads/main', 'abc');
  expect(tracking.interval).toBe(0);
  expect(tracking.fetched).toBeUndefined();
  expect(fetchAge(1000, 7201000)).toBe('Fetched 2h ago');
});

it('ignores a tracking response that arrived after switching checkouts', async () => {
  let resolve!: (r: NetworkReview) => void;
  vi.spyOn(api, 'networkReview').mockImplementationOnce(() => new Promise(done => resolve = done));
  const old = tracking.load('one', 'refs/heads/main', 'abc');
  await tracking.load('two');
  resolve(review);
  await old;
  expect(tracking.counts).toBeUndefined();
});

it('points an unborn branch to the first commit and never requests a remote review', async () => {
  const read = vi.spyOn(api, 'networkReview');
  const onchanges = vi.fn();
  store.id = 'fresh';
  store.status = { currentRef: 'refs/heads/main', branch: 'main', head: '', root: '/', repo: 'demo',
    changedCount: 0, stagedCount: 0, trackedChanges: false };
  render(StatusBar, { onaction: vi.fn(), onchanges });
  await fireEvent.click(screen.getByText('No commits yet'));
  expect(onchanges).toHaveBeenCalledWith(false);
  expect(read).not.toHaveBeenCalled();
});
