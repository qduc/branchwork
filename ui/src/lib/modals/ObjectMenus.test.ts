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
  expect(tag.hasAttribute('aria-haspopup')).toBe(false);
  expect(tag.getAttribute('aria-keyshortcuts')).toBe('Shift+F10');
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
  expect(target.hasAttribute('aria-haspopup')).toBe(false);
  expect(target.getAttribute('aria-keyshortcuts')).toBe('Shift+F10');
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

it('keeps a missing or filtered-out stash out of the preview and action buttons', async () => {
  const rows = [{ id: 'a', slot: 'stash@{0}', title: 'Alpha' }, { id: 'b', slot: 'stash@{1}', title: 'Beta' }];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const params = new URL(path, location.href).searchParams;
    if (params.get('op') !== 'show') return Response.json(rows);
    expect(params.get('mode')).toBe('split');
    return Response.json({ files: ['staged', 'unstaged'].map(source => ({ source, path: 'note', status: 'M' })) });
  }));
  checkoutStore.configure('stash-filter');
  render(StashTab, { initial: 'removed' });
  await screen.findByText('That stash is no longer available.');
  const drop = screen.getByRole<HTMLButtonElement>('button', { name: 'Drop…' });
  expect(drop.disabled).toBe(true);
  const search = screen.getByLabelText('Find stashes');
  await fireEvent.input(search, { target: { value: 'alpha' } });
  await fireEvent.keyDown(search, { key: 'Enter' });
  await screen.findByRole('button', { name: 'M note staged' });
  expect(screen.getByRole('button', { name: 'M note unstaged' })).toBeTruthy();
  expect(drop.disabled).toBe(false);
  await fireEvent.input(search, { target: { value: 'beta' } });
  expect(drop.disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'M note staged' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply and remove…' }).disabled).toBe(true);
});

it('reviews each saved side of a stash independently, with read-only diff shortcuts and patch details', async () => {
  const request = vi.fn(async (path: string, _init?: RequestInit) => {
    const params = new URL(path, location.href).searchParams;
    if (params.get('op') !== 'show') return Response.json([{ id: 'abc', slot: 'stash@{0}', title: 'Draft' }]);
    if (params.get('mode') === 'split') return Response.json({ files: [
      { path: 'note', status: 'M', source: 'staged' },
      { path: 'note', status: 'M', source: 'unstaged' },
      { path: 'new', status: 'A', source: 'untracked' },
    ] });
    const source = params.get('source');
    const file = params.get('file');
    return Response.json({ text: `diff --git a/${file} b/${file}\n@@ -1 +1 @@\n-old\n+saved ${source} text\n`, next: false });
  });
  vi.stubGlobal('fetch', request);
  checkoutStore.configure('stash-review');
  render(StashTab, {});
  const staged = await screen.findByRole('button', { name: 'M note staged' });
  await fireEvent.click(staged);
  const changes = screen.getByRole('region', { name: 'Diff content' });
  const labels = screen.getByRole('group', { name: 'Compared revisions' });
  await waitFor(() => expect(changes.textContent).toContain('saved staged text'));
  expect(labels.textContent).toMatch(/Base commit.*Stashed index/);
  expect(within(changes).getByText('Patch details')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Stage hunk' })).toBeNull();
  await fireEvent.keyDown(staged, { key: 'F7' });
  expect(document.activeElement).toBe(changes);
  await fireEvent.keyDown(changes, { key: 'F8' });
  await waitFor(() => expect(changes.textContent).toContain('saved unstaged text'));
  expect(labels.textContent).toMatch(/Stashed index.*Stashed working tree/);
  const unstaged = screen.getByRole('button', { name: 'M note unstaged', pressed: true });
  expect(document.activeElement).toBe(unstaged);
  await fireEvent.keyDown(unstaged, { key: 'F8' });
  await waitFor(() => expect(changes.textContent).toContain('saved untracked text'));
  expect(labels.textContent).toMatch(/Empty file.*Untracked in stash/);
  await fireEvent.keyDown(changes, { key: 'F8', shiftKey: true });
  await waitFor(() => expect(changes.textContent).toContain('saved unstaged text'));
  expect(document.activeElement).toBe(unstaged);
  expect(request.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true);
});

it('allows keyboard paging and opening the exact matching tag', async () => {
  const onopencommit = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const offset = Number(new URL(path, location.href).searchParams.get('offset'));
    const exact = { name: 'v1', id: 'first' };
    return Response.json({ items: [offset ? { name: 'v51', id: 'last' } : exact], exact: offset ? null : exact, matches: 51, offset });
  }));
  render(TagsModal, { open: true, onaction: vi.fn(), oncreate: vi.fn(), onopencommit });
  await fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  const last = await screen.findByRole('button', { name: 'v51 last' });
  await waitFor(() => expect(document.activeElement).toBe(last));
  await fireEvent.keyDown(last, { key: 'ArrowUp' });
  const search = screen.getByLabelText('Find tags');
  expect(document.activeElement).toBe(search);
  await fireEvent.input(search, { target: { value: 'v1' } });
  await screen.findByRole('button', { name: 'v1 first' });
  await fireEvent.keyDown(search, { key: 'Enter' });
  expect(onopencommit).toHaveBeenCalledWith('first');
});

it('uses the resolved tag commit for comparisons and export, and disables them for non-commits', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    items: [{ name: 'v1', id: 'first' }, { name: 'tree-only', id: null }], exact: null, matches: 2, offset: 0,
  })));
  const onaction = vi.fn();
  render(TagsModal, { open: true, onaction, oncreate: vi.fn(), onopencommit: vi.fn() });
  const tag = await screen.findByRole('button', { name: 'v1 first' });
  const commands = [['Compare with HEAD', 'compare'], ['Compare with working tree', 'working'], ['Export commit patch (first parent)…', 'export-commit']];
  for (const [name, command] of commands) {
    await fireEvent.contextMenu(tag);
    await fireEvent.click(screen.getByRole('menuitem', { name }));
    expect(onaction).toHaveBeenLastCalledWith(command + ':first');
  }
  await fireEvent.contextMenu(screen.getByRole('button', { name: 'tree-only No commit' }));
  for (const [name] of commands) expect(screen.getByRole<HTMLButtonElement>('menuitem', { name }).disabled).toBe(true);
});

it('keeps keyboard focus on a moved stash after refreshing a stale review', async () => {
  const draft = { id: 'draft', slot: 'stash@{0}', title: 'Draft' };
  let entries = [draft];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const op = new URL(path, window.location.origin).searchParams.get('op');
    if (op === 'show') return Response.json({ files: [] });
    if (op === 'apply') return new Response('The stash list changed.', { status: 400 });
    return Response.json(entries);
  }));
  checkoutStore.configure('stash-refresh');
  render(StashTab, {});
  const target = await screen.findByRole('button', { name: 'stash@{0} · Draft' });
  await waitFor(() => expect(target.getAttribute('aria-disabled')).toBe('false'));
  target.focus();
  await fireEvent.keyDown(target, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Apply and keep…' }));
  const refresh = await screen.findByRole('button', { name: 'Refresh stash list' });
  refresh.focus();
  entries = [
    { id: 'other', title: 'Other', slot: 'stash@{0}' },
    { ...draft, slot: 'stash@{1}' },
    { id: 'other', title: 'Other', slot: 'stash@{2}' },
  ];
  await fireEvent.click(refresh);
  const moved = await screen.findByRole('button', { name: 'stash@{1} · Draft' });
  await waitFor(() => expect(document.activeElement).toBe(moved));
  expect(moved.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getAllByRole('button', { name: /· Other/ })).toHaveLength(2);
});
