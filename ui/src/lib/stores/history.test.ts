import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkoutStore } from './checkout.svelte';

const commit = (id: string) => ({ id, parents: [], author: '', subject: id, date: '', refs: '' });

afterEach(() => {
  checkoutStore.cancelHistory();
  vi.unstubAllGlobals();
});

describe('history paging', () => {
  it('remembers previous search cursors and selects a commit from each result page', async () => {
    const fetch = vi.fn(async (path: string) => {
      const cursor = new URL(path, window.location.origin).searchParams.get('cursor');
      const rows = cursor === 'second' ? [commit('two')] : cursor === 'third' ? [commit('three')] : [commit('one')];
      return Response.json({ rows, nextCursor: cursor === 'second' ? 'third' : cursor === 'third' ? null : 'second' });
    });
    vi.stubGlobal('fetch', fetch);

    await checkoutStore.loadHistory({ q: 'subject' });
    await checkoutStore.loadHistory(undefined, 2);
    await checkoutStore.loadHistory(undefined, 3);
    await checkoutStore.loadHistory(undefined, 2);

    expect(checkoutStore.historyPage).toBe(2);
    expect(checkoutStore.activeCommit?.id).toBe('two');
    expect(fetch.mock.calls[3][0]).toContain('cursor=second');
  });

  it('ignores an older result even when the transport still resolves it after cancellation', async () => {
    let resolveOld: (response: Response) => void = () => {};
    const old = new Promise<Response>(resolve => resolveOld = resolve);
    vi.stubGlobal('fetch', vi.fn((path: string) => {
      if (path.includes('/cancel')) return Promise.resolve(Response.json({ ok: true }));
      if (path.includes('q=old')) return old;
      return Promise.resolve(Response.json({ rows: [commit('new')], nextCursor: null }));
    }));
    const pending = checkoutStore.loadHistory({ q: 'old' });
    await checkoutStore.loadHistory({ q: 'new' });
    resolveOld(Response.json({ rows: [commit('old')], nextCursor: null }));
    await pending;

    expect(checkoutStore.historyLoading).toBe(false);
    expect(checkoutStore.activeCommit?.id).toBe('new');
  });

  it('locates an exact commit whose saved page was invalidated by a history change', async () => {
    const id = 'a'.repeat(40);
    const fetch = vi.fn(async (path: string) => {
      const query = new URL(path, window.location.origin).searchParams;
      if (query.has('cursor')) return new Response('History changed. Refresh to restart from the first page.', { status: 400 });
      if (query.get('locate') === id) return Response.json({ rows: [commit(id)], page: 2 });
      return Response.json({ rows: [commit('other')], page: 1 });
    });
    vi.stubGlobal('fetch', fetch);

    await checkoutStore.loadHistory({ branch: 'topic' }, 2, undefined, { commitId: id, cursor: 'stale' });

    expect(fetch.mock.calls[1][0]).toContain('page=2');
    expect(fetch.mock.calls[2][0]).toContain(`locate=${id}`);
    expect(checkoutStore.historyPage).toBe(3);
    expect(checkoutStore.activeCommit?.id).toBe(id);
  });

  it('keeps a missing search selection empty instead of selecting a different commit', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ rows: [commit('another')] })));
    await checkoutStore.loadHistory({ q: 'subject' }, 1, undefined, { commitId: 'missing' });
    expect(checkoutStore.activeCommit).toBeNull();
    expect(checkoutStore.historyError).toBe('Commit not found in this history.');
  });
});

it('keeps same-scope results on a missed jump but never shows old results under failed filters', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ rows: [commit('main-tip')] }))
    .mockResolvedValueOnce(Response.json({ found: false }))
    .mockResolvedValueOnce(new Response('Unknown revision', { status: 400 }));
  vi.stubGlobal('fetch', fetch);
  await checkoutStore.loadHistory({ branch: 'main' });
  await checkoutStore.loadHistory({ branch: 'main' }, 1, 'missing');
  expect(checkoutStore.activeCommit?.id).toBe('main-tip');
  await checkoutStore.loadHistory({ branch: 'deleted' });
  expect(checkoutStore.historyError).toBe('Unknown revision');
  expect(checkoutStore.activeCommit).toBeNull();
  expect(checkoutStore.history).toBeNull();
});
