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
});
