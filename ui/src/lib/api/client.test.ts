import { afterEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from './client';

afterEach(() => vi.unstubAllGlobals());

it('only asks for recovery availability on ordinary checkout refreshes', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetcher);
  await new BranchworkClient('checkout').getActionState();
  expect(fetcher).toHaveBeenCalledWith('/r/checkout/api/action?op=state&recovery=availability', expect.anything());
});

it('reviews and applies the same hunk snapshot in a detached checkout', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'review-token', header: '@@ -5 +5 @@' })))
    .mockResolvedValueOnce(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', fetcher);
  const client = new BranchworkClient('linked checkout');
  const snapshot = { file: 'notes [work].txt', hunk: 1, tree: 'index', head: 'commit', currentRef: '', snapshot: 'patch-token' };
  const review = await client.reviewDiscardHunk(snapshot);
  await client.discardHunk(snapshot, review.token);

  const [[reviewUrl, reviewRequest], [applyUrl, applyRequest]] = fetcher.mock.calls;
  expect(new URL(reviewUrl, window.location.href).pathname).toBe('/r/linked%20checkout/api/discard-hunk');
  const parameters = new URLSearchParams(reviewUrl.split('?')[1]);
  expect(Object.fromEntries(parameters)).toEqual({ ...snapshot, hunk: '1' });
  expect(reviewRequest.method).toBeUndefined();
  parameters.set('token', 'review-token');
  expect(new URLSearchParams(applyUrl.split('?')[1])).toEqual(parameters);
  expect(applyRequest).toMatchObject({ method: 'POST', body: '' });
});

it('sends the selected files in bulk discard apply mode', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', fetcher);
  await new BranchworkClient('checkout').discardUnstagedFiles({ token: 'review-token' }, 'one.txt\0two.txt');
  expect(fetcher).toHaveBeenCalledWith('/r/checkout/api/discard-unstaged?token=review-token&mode=apply',
    expect.objectContaining({ method: 'POST', body: 'one.txt\0two.txt' }));
});

it('uses the reviewed checkout revision and exact files for untracked deletion', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response('{"token":"review-token","files":[]}'))
    .mockResolvedValueOnce(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', fetcher);
  const client = new BranchworkClient('checkout');
  const revision = { tree: 'index', head: '', currentRef: 'refs/heads/main' };
  const paths = ['one.txt', 'two [literal].txt'];
  const review = await client.reviewDeleteUntracked(revision, paths);
  await client.deleteUntracked(revision, paths, review.token);

  const [[reviewUrl, reviewRequest], [applyUrl, applyRequest]] = fetcher.mock.calls;
  expect(Object.fromEntries(new URLSearchParams(reviewUrl.split('?')[1]))).toEqual({ ...revision, mode: 'review' });
  expect(Object.fromEntries(new URLSearchParams(applyUrl.split('?')[1]))).toEqual({ ...revision, mode: 'apply', token: 'review-token' });
  for (const request of [reviewRequest, applyRequest]) {
    expect(request).toMatchObject({ method: 'POST', body: paths.join('\0') });
  }
});

it('supports message-only amendments against the reviewed commit and index', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response('{"message":"original","paths":["staged.txt"],"count":1}'))
    .mockResolvedValueOnce(new Response('{"ok":true,"id":"new-commit","currentRef":""}'));
  vi.stubGlobal('fetch', fetcher);
  const client = new BranchworkClient('checkout');
  const revision = { tree: 'reviewed-index', head: 'reviewed-commit', currentRef: '' };
  await client.previewAmend(revision);
  await client.commit('updated', revision, 'message');

  const [[reviewUrl], [applyUrl, request]] = fetcher.mock.calls;
  expect(Object.fromEntries(new URLSearchParams(reviewUrl.split('?')[1]))).toEqual({ ...revision, amend: '1' });
  expect(Object.fromEntries(new URLSearchParams(applyUrl.split('?')[1]))).toEqual({ ...revision, amend: 'message' });
  expect(request).toMatchObject({ method: 'POST', body: 'updated' });
});

it('advances patch pages using a boolean next flag and stops at the last page', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ text: 'first page\n', page: 0, next: true, token: 'patch' })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ text: 'last page\n', page: 1, next: false, token: 'patch' })));
  vi.stubGlobal('fetch', fetcher);
  const text = await new BranchworkClient('checkout').compareFile({ from: 'base', to: 'head', file: 'notes.txt' });

  expect(text).toBe('first page\nlast page\n');
  expect(fetcher).toHaveBeenCalledTimes(2);
  const lastQuery = new URL(fetcher.mock.calls[1][0], window.location.href).searchParams;
  expect(lastQuery.get('patchPage')).toBe('1');
  expect(lastQuery.get('expectedPatch')).toBe('patch');
});
