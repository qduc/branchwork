import { afterEach, describe, expect, it, vi } from 'vitest';
import { restoreDiffLocation, activeDiff } from './diffTabs.svelte';
import { toolTabs } from './toolTabs.svelte';
import { router } from './router.svelte';
import { workspaceStore } from './workspace.svelte';

afterEach(() => {
  history.replaceState(null, '', '/');
  window.dispatchEvent(new PopStateEvent('popstate'));
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('checkout routes', () => {
  it('restores the route and native selection on back and forward navigation', async () => {
    const invoke = vi.fn(async () => undefined);
    vi.stubGlobal('__TAURI__', { core: { invoke } });
    router.checkout('one');
    router.workspace();
    expect(workspaceStore.returnTo).toBe('one');
    history.replaceState(null, '', '/index.html?repo=two&view=changes');
    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(router.route).toEqual({ page: 'checkout', checkoutId: 'two', initialView: 'changes' });
    await vi.waitFor(() => expect(invoke.mock.calls).toEqual([
      ['remember_checkout', { id: 'one' }],
      ['remember_checkout', { id: null }],
      ['remember_checkout', { id: 'two' }]
    ]));
  });

  it('ignores unsupported views and malformed web paths', () => {
    history.replaceState(null, '', '/r/one/?view=unknown');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(router.route).toEqual({ page: 'checkout', checkoutId: 'one', initialView: undefined });

    history.replaceState(null, '', '/r/%/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(router.route).toEqual({ page: 'workspace' });
  });

  it('revisits each tool and diff, then returns from the whole editor to its opener', async () => {
    const id = 'investigate';
    const tree = { kind: 'tree', ref: 'main' } as const;
    const entry = { id: 'commit', file: 'note' };
    router.checkout(id, 'history');
    router.recordTool(id, tree);
    router.recordTool(id, tree);
    router.recordDiff(id, entry, null);
    router.recordTool(id, { kind: 'lines', target: { ref: 'commit', path: 'note', start: 1, end: 1 } });
    router.back();
    await vi.waitFor(() => expect(router.editorDestination).toMatchObject({ entry }));
    router.back();
    await vi.waitFor(() => expect(router.editorDestination).toMatchObject({ tool: tree }));
    router.back();
    await vi.waitFor(() => expect(router.editorDestination).toBeNull());
    router.forward();
    await vi.waitFor(() => expect(router.editorDestination).toMatchObject({ tool: tree }));
    expect(router.returnFromEditor()).toBe(true);
    await vi.waitFor(() => expect(router.editorDestination).toBeNull());
    expect(router.route).toMatchObject({ checkoutId: id, initialView: 'history' });
  });

  it('resumes a review after switching without sending Escape to another repository', async () => {
    const id = 'resume';
    const entry = { id: 'commit', file: 'note' };
    router.checkout(id, 'history');
    restoreDiffLocation(id, entry, { path: 'second' });
    router.recordDiff(id, entry, { path: 'second' });
    router.checkout('other');
    router.checkout(id);
    expect(router.editorDestination).toMatchObject({ entry, file: { path: 'second' } });
    router.recordTool(id, { kind: 'stash' });
    expect(router.returnFromEditor()).toBe(true);
    await vi.waitFor(() => expect(router.editorDestination).toBeNull());
    expect(router.route).toMatchObject({ checkoutId: id });
    router.back();
    await vi.waitFor(() => expect(router.route).toMatchObject({ checkoutId: 'other' }));
    toolTabs.open(id, { kind: 'tree', ref: 'main' });
    router.checkout(id, 'changes');
    expect(toolTabs.active(id)).toBeNull();
    expect(activeDiff(id)).toBeNull();
    expect(router.editorDestination).toBeNull();
  });

  it('skips a resolved conflict when returning from another checkout', async () => {
    const id = 'merge';
    const conflict = { kind: 'conflict', file: 'work.txt' } as const;
    router.checkout(id, 'recovery');
    toolTabs.open(id, conflict);
    router.recordTool(id, conflict);
    router.checkout('unrelated');
    toolTabs.close(id, 'conflict:work.txt');
    router.back();
    await vi.waitFor(() => expect(router.route).toMatchObject({ checkoutId: id, initialView: 'recovery' }));
    expect(router.editorDestination).toBeNull();
    router.forward();
    await vi.waitFor(() => expect(router.route).toMatchObject({ checkoutId: 'unrelated' }));
  });

  it('traverses views and exact diff files, and closes a review with one return to Log', async () => {
    router.checkout('reviewed', 'changes');
    router.checkout('reviewed', 'history');
    const entry = { id: 'merge', file: 'src/one.ts', parent: 'parent' };
    const file = { path: 'src/two.ts', oldPath: 'src/renamed.ts' };
    router.recordDiff('reviewed', entry, null);
    router.recordDiff('reviewed', entry, file);

    router.back();
    await vi.waitFor(() => expect(router.editorDestination).toMatchObject({ checkoutId: 'reviewed', entry, file: null }));
    router.forward();
    await vi.waitFor(() => expect(router.editorDestination).toMatchObject({ entry, file }));
    expect(router.returnFromEditor()).toBe(true);
    await vi.waitFor(() => expect(router.editorDestination).toBeNull());
    expect(router.route).toEqual({ page: 'checkout', checkoutId: 'reviewed', initialView: 'history' });
    router.back();
    await vi.waitFor(() => expect(router.route).toEqual({ page: 'checkout', checkoutId: 'reviewed', initialView: 'changes' }));
  });
});

it('skips removed worktree history in both directions and permits its ID after re-registration', async () => {
  const repo = { id: 'linked', path: '/example/linked', name: 'linked' };
  let registered = true;
  vi.stubGlobal('fetch', async (path: string) => Response.json(path.includes('summary=linked') ? repo :
    { repos: registered ? [repo] : [], canAdd: true }));
  await workspaceStore.load();
  router.checkout('source', 'changes');
  router.checkout('linked', 'history');
  router.checkout('linked', 'worktrees');
  router.checkout('source', 'worktrees');
  registered = false;
  await workspaceStore.load();
  router.back();
  await vi.waitFor(() => expect(router.route).toEqual({ page: 'checkout', checkoutId: 'source', initialView: 'changes' }));
  router.forward();
  await vi.waitFor(() => expect(router.route).toEqual({ page: 'checkout', checkoutId: 'source', initialView: 'worktrees' }));
  expect(localStorage.getItem('branchwork.last-checkout')).toBe('"source"');
  registered = true;
  await workspaceStore.load();
  router.back();
  await vi.waitFor(() => expect(router.route).toEqual({ page: 'checkout', checkoutId: 'linked', initialView: 'worktrees' }));
});

it('returns a missing native startup checkout to Workspace without remembering it again', async () => {
  localStorage.setItem('branchwork.last-checkout', '"missing"');
  const invoke = vi.fn(async (command: string) => command === 'desktop_request'
    ? { status: 400, mime: 'text/plain', body: 'Folder not found' } : undefined);
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  vi.resetModules();
  const { router: restored } = await import('./router.svelte');
  await vi.waitFor(() => expect(restored.route).toEqual({ page: 'workspace' }));
  expect(localStorage.getItem('branchwork.last-checkout')).toBeNull();
  expect(location.search).toBe('?overview=1');
});
