import { afterEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from './client';

afterEach(() => vi.unstubAllGlobals());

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
