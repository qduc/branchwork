import { afterEach, describe, expect, it, vi } from 'vitest';
import { workspaceStore } from './workspace.svelte';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('workspace registry', () => {
  it('enriches the list with checkout summaries used by the attention filters', async () => {
    const repo = { id: 'one', name: 'One', path: '/one' };
    const fetch = vi.fn(async (path: string) => path.includes('summary=one')
      ? Response.json({ ...repo, changed: 2, ahead: 1, operation: 'merge', checkedAt: 1 })
      : Response.json({ repos: [repo], defaultId: 'one', canAdd: true }));
    vi.stubGlobal('fetch', fetch);

    await workspaceStore.load();
    await vi.waitFor(() => expect(workspaceStore.checking).toBe(false));

    expect(fetch).toHaveBeenCalledWith('/api/workspace?summary=0&cached=1', expect.anything());
    expect(workspaceStore.canAdd).toBe(true);
    expect(workspaceStore.attentionCount).toBe(1);
    expect(workspaceStore.repos[0]).toMatchObject({ changed: 2, ahead: 1, operation: 'merge' });
  });

  it('removes a saved checkout and clears its startup selection', async () => {
    const fetch = vi.fn(async (_path: string, options: RequestInit) => options.method === 'POST'
      ? Response.json({ ok: true })
      : Response.json({ repos: [], defaultId: null, canAdd: true }));
    vi.stubGlobal('fetch', fetch);
    localStorage.setItem('branchwork.last-checkout', JSON.stringify('one'));
    await workspaceStore.forget('one');

    expect(fetch).toHaveBeenCalledWith('/api/workspace?op=remove&id=one', expect.objectContaining({ method: 'POST' }));
    expect(workspaceStore.repos).toEqual([]);
    expect(localStorage.getItem('branchwork.last-checkout')).toBeNull();
  });

  it('rechecks only the previously unavailable repository when it is opened again', async () => {
    const repo = { id: 'restored', name: 'Restored', path: '/restored' };
    let error: string | null = 'Folder missing';
    const fetch = vi.fn(async (path: string) => Response.json(path.includes('summary=restored')
      ? { ...repo, error, checkedAt: 1 }
      : { repos: [repo], canAdd: true }));
    vi.stubGlobal('fetch', fetch);
    await workspaceStore.load();
    await vi.waitFor(() => expect(workspaceStore.checking).toBe(false));
    expect(workspaceStore.unavailable(repo.id)).toBe(true);

    error = null;
    fetch.mockClear();
    workspaceStore.includeRepository(repo.id);
    await vi.waitFor(() => expect(workspaceStore.unavailable(repo.id)).toBe(false));
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/workspace?summary=restored', expect.anything());
  });
});
