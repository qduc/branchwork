import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../stores/checkout.svelte';
import StashTab from '../views/diff/StashTab.svelte';
import TagsModal from './TagsModal.svelte';
import StashActionModal from './StashActionModal.svelte';

afterEach(() => {
  cleanup();
  checkoutStore.dispose();
  vi.unstubAllGlobals();
});

it('keeps the tag dialog open on menu Escape and browses the targeted commit tree', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    items: [{ name: 'v1', id: 'first' }, { name: 'v2', id: 'second' }], exact: null, matches: 2, offset: 0,
  })));
  const onaction = vi.fn();
  render(TagsModal, { open: true, onaction, oncreate: vi.fn(), onopencommit: vi.fn() });
  const tag = await screen.findByRole('button', { name: 'v2 second' });
  await fireEvent.contextMenu(tag);
  const menu = screen.getByRole('menu', { name: 'Actions for tag v2' });
  await fireEvent.keyDown(within(menu).getByRole('menuitem', { name: 'Open tagged commit' }), { key: 'Escape' });
  expect(screen.getByRole('dialog', { name: 'Tags' })).toBeTruthy();
  expect(document.activeElement).toBe(tag);

  await fireEvent.keyDown(tag, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Browse tagged tree' }));
  expect(onaction).toHaveBeenCalledWith('tree:second');
});

it('reviews dropping the clicked stash even when another stash is previewed', async () => {
  const stashes = [{ id: 'first', slot: 'stash@{0}', title: 'First' }, { id: 'second', slot: 'stash@{1}', title: 'Second' }];
  const request = vi.fn(async (path: string, _init?: RequestInit) => {
    const url = new URL(path, window.location.origin);
    if (!url.pathname.endsWith('/stashes')) return Response.json({});
    switch (url.searchParams.get('op')) {
      case 'show': return Response.json({ files: [] });
      case 'drop': return Response.json({ token: 'review', branch: 'main', files: [] });
      default: return Response.json(stashes);
    }
  });
  vi.stubGlobal('fetch', request);
  checkoutStore.configure('stash-menu');
  render(StashTab, {});

  const target = await screen.findByRole('button', { name: 'stash@{1} · Second' });
  await waitFor(() => expect(target.getAttribute('aria-disabled')).toBe('false'));
  target.focus();
  await fireEvent.keyDown(target, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Drop stash…' }));
  const review = screen.getByRole('dialog', { name: 'Drop stash' });
  expect(within(review).getByText('Remove stash@{1} from the stash list.')).toBeTruthy();
  await fireEvent.click(within(review).getByRole('button', { name: 'Cancel' }));
  const requests = request.mock.calls.filter(([url]) => url.includes('op=drop'));
  expect(requests).toHaveLength(1);
  expect(requests[0][0]).toContain('id=second');
  expect(requests[0][1]?.method ?? 'GET').toBe('GET');
});

it('saves a stash from a popover beside its button, while dropping one stays a blocking review', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ token: 't', branch: 'main', files: ['a.txt'] })));
  checkoutStore.configure('stash-save');
  const { unmount } = render(StashActionModal, { open: true, action: 'save' });
  const save = await screen.findByRole('dialog', { name: 'Save stash' });
  expect(save.getAttribute('aria-modal'), 'Saving leaves the checkout usable').toBe('false');
  expect(within(save).getByRole('textbox', { name: 'Stash message' })).toBeTruthy();
  await within(save).findByText('1 changed file');
  unmount();

  render(StashActionModal, { open: true, action: 'drop', entry: { id: 'x', slot: 'stash@{0}', title: 'Work' } });
  expect((await screen.findByRole('dialog', { name: 'Drop stash' })).getAttribute('aria-modal')).toBe('true');
});
