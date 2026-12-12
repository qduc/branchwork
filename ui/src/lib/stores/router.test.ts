import { afterEach, describe, expect, it, vi } from 'vitest';
import { router } from './router.svelte';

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

  it('traverses views and exact diff files, and closes a review with one return to Log', async () => {
    router.checkout('reviewed', 'changes');
    router.checkout('reviewed', 'history');
    const entry = { id: 'merge', file: 'src/one.ts', parent: 'parent' };
    const file = { path: 'src/two.ts', oldPath: 'src/renamed.ts' };
    router.recordDiff('reviewed', entry, null);
    router.recordDiff('reviewed', entry, file);

    router.back();
    await vi.waitFor(() => expect(router.diffDestination).toMatchObject({ checkoutId: 'reviewed', entry, file: null }));
    router.forward();
    await vi.waitFor(() => expect(router.diffDestination?.file).toEqual(file));
    expect(router.returnFromDiff()).toBe(true);
    await vi.waitFor(() => expect(router.diffDestination).toBeNull());
    expect(router.route).toEqual({ page: 'checkout', checkoutId: 'reviewed', initialView: 'history' });
    router.back();
    await vi.waitFor(() => expect(router.route).toEqual({ page: 'checkout', checkoutId: 'reviewed', initialView: 'changes' }));
  });
});
