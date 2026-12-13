import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { router } from '../../stores/router.svelte';
import { workspaceStore } from '../../stores/workspace.svelte';
import * as transport from '../../api/transport';
import WorkspaceView from './WorkspaceView.svelte';

afterEach(() => {
  cleanup();
  workspaceStore.query = '';
  workspaceStore.status = '';
  workspaceStore.attentionOnly = false;
  workspaceStore.order = 'saved';
  workspaceStore.returnTo = '';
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
  expect(last.hasAttribute('aria-haspopup')).toBe(false);
  expect(last.getAttribute('aria-keyshortcuts')).toBe('Shift+F10');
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
  expect(within(screen.getByRole('form', { name: 'Try a sample repository' })).queryByRole('button', { name: 'Choose parent…' })).toBeNull();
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

it('suggests an editable sample folder, keeps the chosen name and waits for explicit creation', async () => {
  vi.spyOn(transport, 'isNative').mockReturnValue(true);
  const picker = vi.spyOn(transport, 'chooseNativeDirectory')
    .mockResolvedValueOnce({ path: 'C:\\', separator: '\\' })
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ path: 'D:\\My Projects', separator: '\\' });
  const create = vi.spyOn(workspaceStore, 'action').mockRejectedValue(new Error('Folder already exists'));
  vi.stubGlobal('fetch', async () => Response.json({ repos: [], canAdd: true }));
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Try a sample…' }));
  const form = within(screen.getByRole('form', { name: 'Try a sample repository' }));
  const field = form.getByLabelText<HTMLInputElement>('New sample folder');
  const choose = form.getByRole('button', { name: 'Choose parent…' });
  await fireEvent.click(choose);
  expect(picker).toHaveBeenCalledWith('sample-parent', '');
  await waitFor(() => expect(field.value).toBe('C:\\branchwork-sample'));
  expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe('branchwork-sample');
  await fireEvent.input(field, { target: { value: 'C:\\Demo' } });
  await fireEvent.click(choose);
  expect(field.value).toBe('C:\\Demo');
  await fireEvent.click(choose);
  await waitFor(() => expect(field.value).toBe('D:\\My Projects\\Demo'));
  expect(document.activeElement).toBe(field);
  expect(create).not.toHaveBeenCalled();
  await fireEvent.click(form.getByRole('button', { name: 'Create sample' }));
  expect(create).toHaveBeenCalledExactlyOnceWith('sample', field.value);
  expect((await form.findByRole('alert')).textContent).toBe('Folder already exists');
  await fireEvent.input(field, { target: { value: 'D:\\My Projects\\Demo 2' } });
  expect(form.queryByRole('alert')).toBeNull();
});

it('opens the new sample even when the refreshed list replaces the welcome card', async () => {
  const sample = { id: 'sample', name: 'Sample', path: '/sample' };
  let created = false;
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    if (options.method === 'POST') {
      created = path.includes('op=sample') && options.body === sample.path;
      return Response.json({ id: sample.id });
    }
    return Response.json(path.includes('summary=sample') ? sample : { repos: created ? [sample] : [], canAdd: true });
  });
  const finish = vi.fn();
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => finish });
  await fireEvent.click(await screen.findByRole('button', { name: 'Try a sample…' }));
  await fireEvent.input(screen.getByLabelText('New sample folder'), { target: { value: sample.path } });
  await fireEvent.click(screen.getByRole('button', { name: 'Create sample' }));
  await waitFor(() => expect(finish).toHaveBeenCalledWith(sample.id));
});

it('discovers distinct paths, identifies saved entries, and adds one without opening or shifting the others', async () => {
  const saved = { id: 'first', name: 'api', path: '/projects/work/api' };
  const other = { id: 'second', name: 'api', path: '/projects/play/api' };
  const repos = [saved];
  const writes: string[] = [];
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    if (path.includes('op=discover')) return Response.json({ repos: [
      { name: 'api', path: saved.path, saved: true }, { name: 'api', path: other.path, saved: false },
    ] });
    if (path.includes('op=add')) {
      writes.push(String(options.body));
      repos.push(other);
      return Response.json({ id: other.id });
    }
    return Response.json(repos.find(repo => path.includes('summary=' + repo.id)) ?? { repos, canAdd: true });
  });
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });
  const folder = await screen.findByLabelText('Folder path');
  await fireEvent.input(folder, { target: { value: '/projects' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Find repositories' }));
  const results = within(screen.getByRole('region', { name: 'Repositories found' }));
  const entries = await results.findAllByRole<HTMLButtonElement>('button');
  expect(results.getByText('…/work/api')).toBeTruthy();
  expect(results.getByText('…/play/api')).toBeTruthy();
  expect(results.getByRole('button', { name: /\/projects\/play\/api/ })).toBe(entries[1]);
  expect(entries.map(button => button.disabled)).toEqual([true, false]);
  await waitFor(() => expect(document.activeElement).toBe(entries[1]));
  await fireEvent.click(entries[1]);
  await waitFor(() => expect(entries[1].disabled).toBe(true));
  await waitFor(() => expect(document.activeElement).toBe(folder));
  expect(writes).toEqual([other.path]);
  const recent = within(screen.getByRole('list', { name: 'Recent repositories' }));
  expect(recent.getByText('…/work/api')).toBeTruthy();
  await fireEvent.input(screen.getByLabelText('Find saved repositories'), { target: { value: 'play' } });
  expect(recent.getByText('…/play/api')).toBeTruthy();
  expect(recent.getByTitle(other.path)).toBeTruthy();
  expect(recent.getByRole('button', { name: 'Forget ' + other.path })).toBeTruthy();
  await fireEvent.input(folder, { target: { value: '/elsewhere' } });
  expect(results.queryAllByRole('button')).toHaveLength(0);
});

it('confirms the exact path before forgetting and restores focus after cancellation or removal', async () => {
  let repos = ['Alpha', 'Beta'].map(name => ({ name, path: '/' + name, id: name }));
  const removed: string[] = [];
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    if (options.method === 'POST') {
      const id = new URL(path, location.href).searchParams.get('id')!;
      removed.push(id);
      repos = repos.filter(repo => repo.id !== id);
      return Response.json({ ok: true });
    }
    return Response.json(repos.find(repo => path.includes('summary=' + repo.id)) ?? { repos, canAdd: true });
  });
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });
  const forget = await screen.findByRole('button', { name: 'Forget Alpha' });
  await fireEvent.click(forget);
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  expect(document.activeElement).toBe(cancel);
  await fireEvent.keyDown(cancel, { key: 'Escape' });
  expect(removed).toEqual([]);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Alpha/ }));
  await fireEvent.click(forget);
  expect(screen.getByText(/Files stay on disk/).textContent).toContain('/Alpha');
  await fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Forget Alpha' })).toBeNull());
  expect(removed).toEqual(['Alpha']);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Beta/ })));
});

it('sorts without changing saved order, retries a missing path and clears an empty filter', async () => {
  const repos = [{ id: 'b', name: 'Bravo', path: '/b' }, { id: 'a', name: 'Alpha', path: '/a' }];
  let missing = true;
  vi.stubGlobal('fetch', async (path: string) => {
    const repo = repos.find(repo => path.includes('summary=' + repo.id));
    return Response.json(repo
      ? { ...repo, error: missing && repo.id === 'a' ? 'No folder' : null }
      : { repos, canAdd: true });
  });
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });
  const retry = await screen.findByRole('button', { name: 'Retry' });
  missing = false;
  await fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Alpha/ }));
  const sort = screen.getByRole('button', { name: 'Repository' });
  const order = () => screen.getAllByRole('listitem').map(row => row.querySelector('strong')?.textContent);
  await fireEvent.click(sort);
  expect(order()).toEqual(['Alpha', 'Bravo']);
  await fireEvent.click(sort);
  await fireEvent.click(sort);
  expect(order()).toEqual(['Bravo', 'Alpha']);
  const search = screen.getByRole('textbox', { name: 'Find saved repositories' });
  await fireEvent.input(search, { target: { value: 'nonexistent' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(order()).toEqual(['Bravo', 'Alpha']);
  expect(document.activeElement).toBe(search);
});

it('keeps Add feedback and keyboard focus tied to the submitted path', async () => {
  const first = { id: 'first', name: 'api', path: '/one/api' };
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('op=add')) return Response.json({ id: first.id });
    return Response.json(url.includes('summary=first') ? first : { repos: [first], canAdd: true });
  });
  render(WorkspaceView, { onswitch: vi.fn(), begincheckout: () => vi.fn() });
  const path = await screen.findByLabelText('Checkout path');
  path.focus();
  await fireEvent.input(path, { target: { value: first.path } });
  await fireEvent.click(screen.getByRole('button', { name: 'Add repository' }));
  const open = await screen.findByRole('button', { name: 'Open' });
  await waitFor(() => expect(document.activeElement).toBe(open));
  await fireEvent.input(path, { target: { value: '/two/api' } });
  expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
});
