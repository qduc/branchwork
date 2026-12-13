import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { router } from '../../stores/router.svelte';
import WorkspaceView from './WorkspaceView.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('opens Local Changes for the repository whose row opens the context menu', async () => {
  const repos = [{ id: 'alpha', name: 'Alpha', path: '/alpha' }, { id: 'beta', name: 'Beta', path: '/beta' }];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const summary = repos.find(repo => path.includes(`summary=${repo.id}`));
    return Response.json(summary ?? { repos, defaultId: 'alpha', canAdd: true });
  }));
  const checkout = vi.spyOn(router, 'checkout').mockImplementation(() => {});
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });

  const first = await screen.findByRole('button', { name: /^Alpha/ });
  const last = screen.getByRole('button', { name: /^Beta/ });
  first.focus();
  await fireEvent.contextMenu(last);
  const menu = screen.getByRole('menu', { name: 'Actions for Beta' });
  await fireEvent.keyDown(within(menu).getByRole('menuitem', { name: 'Open repository' }), { key: 'Escape' });
  expect(document.activeElement).toBe(last);
  expect(checkout).not.toHaveBeenCalled();

  await fireEvent.keyDown(last, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Open Local Changes' }));
  expect(checkout).toHaveBeenCalledOnce();
  expect(checkout).toHaveBeenCalledWith('beta', 'changes');
});

it('navigates available repositories from search and between rows with the keyboard', async () => {
  const repos = [
    { id: 'one', name: 'First repo', path: '/one' },
    { id: 'two', name: 'Missing repo', path: '/two', error: 'Path unavailable' },
    { id: 'three', name: 'Last repo', path: '/three' }
  ];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const summary = repos.find(repo => path.includes(`summary=${repo.id}`));
    return Response.json(summary ?? { repos, defaultId: 'one', canAdd: true });
  }));
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });

  const first = await screen.findByRole('button', { name: /^First repo/ });
  const search = screen.getByRole('textbox', { name: 'Find saved repositories' });
  const last = screen.getByRole('button', { name: /^Last repo/ });
  search.focus();

  await fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(first);
  await fireEvent.keyDown(first, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(last);
  await fireEvent.keyDown(last, { key: 'Home' });
  expect(document.activeElement).toBe(first);
  await fireEvent.keyDown(first, { key: 'End' });
  expect(document.activeElement).toBe(last);

  await fireEvent.input(search, { target: { value: 'First' } });
  search.focus();
  await fireEvent.keyDown(search, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(first);
});

it('focuses the matching repository form from the welcome actions in the browser', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ repos: [], defaultId: null, canAdd: true })));
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });

  await fireEvent.click(await screen.findByRole('button', { name: 'Open repository…' }));
  expect(document.activeElement).toBe(screen.getByLabelText('Checkout path'));

  await fireEvent.click(screen.getByRole('button', { name: 'Clone repository…' }));
  const source = screen.getByLabelText('Git URL or source path');
  expect(source.closest('details')?.open).toBe(true);
  expect(document.activeElement).toBe(source);

  await fireEvent.click(screen.getByRole('button', { name: 'Try a sample…' }));
  const folder = screen.getByLabelText('New sample folder');
  expect(document.activeElement, 'The sample asks for its folder in place').toBe(folder);
  expect(screen.queryByRole('dialog')).toBeNull();
  await fireEvent.keyDown(folder, { key: 'Escape' });
  expect(screen.queryByLabelText('New sample folder')).toBeNull();
});

it('offers Back and Forward from the workspace title bar', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ repos: [], defaultId: null, canAdd: false })));
  router.checkout('previous-checkout', 'changes');
  router.workspace();
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });

  const back = screen.getByRole<HTMLButtonElement>('button', { name: 'Back' });
  const forward = screen.getByRole<HTMLButtonElement>('button', { name: 'Forward' });
  expect(back.disabled).toBe(false);
  expect(forward.disabled).toBe(true);
  await fireEvent.click(back);
  await waitFor(() => expect(router.route).toEqual({ page: 'checkout', checkoutId: 'previous-checkout', initialView: 'changes' }));
  expect(forward.disabled).toBe(false);
  await fireEvent.click(forward);
  await waitFor(() => expect(router.route).toEqual({ page: 'workspace' }));
  expect(forward.disabled).toBe(true);
});
