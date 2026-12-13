import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkoutStore as store } from '../../stores/checkout.svelte';
import { workspaceStore } from '../../stores/workspace.svelte';
import { tick } from 'svelte';
import { repositoryLocationActions } from '../../git/repositoryActions';
import TopBar from './TopBar.svelte';

const props = { sidebar: false, onswitch: vi.fn(), onbranch: vi.fn(), ontoggle: vi.fn(), onaction: vi.fn() };
beforeEach(() => {
  store.id = 'demo';
  store.status = { root: '/repo', repo: 'demo', branch: 'main', currentRef: 'refs/heads/main',
    head: 'tip', changedCount: 1, stagedCount: 0, trackedChanges: true };
  store.action = { branches: [{ kind: 'local', ref: 'refs/heads/main', oid: 'tip', name: 'main', branch: 'main' }] };
});
afterEach(() => {
  cleanup();
  store.dispose();
  store.error = '';
  workspaceStore.repos = [];
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('distinguishes three checkouts even while loading or unavailable and keeps the full location accessible', async () => {
  const path = '/projects/work/office/demo';
  store.status!.root = path;
  const { container } = render(TopBar, props);
  const repo = container.querySelector<HTMLButtonElement>('#repo')!;
  const label = repo.querySelector('.button-label')!;
  expect(label.textContent).toBe('demo');
  const repos = ['work/office', 'work/home', 'personal/office'].map((folder, i) => ({
    id: i ? folder : 'demo', path: `/projects/${folder}/demo`, name: 'demo', branch: 'main',
    changed: 1, ahead: null, behind: null, operation: null, error: null,
    tracking: null, progress: null, checkedAt: null,
  }));
  // A newly opened checkout can be known to Git before reaching the registry.
  workspaceStore.repos = repos.slice(1);
  await tick();
  expect(label.textContent).toBe('…/work/office/demo');
  expect(repo.title).toBe(path);
  expect(screen.getByRole('heading', { name: path + ' · main' })).toBeTruthy();
  await fireEvent.keyDown(repo, { key: 'F10', shiftKey: true });
  await fireEvent.keyDown(screen.getByRole('menu', { name: '…/work/office/demo' }), { key: 'Escape' });
  workspaceStore.repos = repos;
  store.status = null;
  await tick();
  expect(label.textContent).toBe('…/work/office/demo');
  expect(screen.getByRole('heading', { name: path + ' · Loading…' })).toBeTruthy();
  store.error = 'Missing folder';
  await tick();
  expect(label.textContent).toBe('…/work/office/demo');
  expect(screen.getByRole('heading', { name: path + ' · Unavailable' })).toBeTruthy();
  expect(repo.disabled).toBe(false);
  workspaceStore.repos = [];
  await tick();
  expect(label.textContent).toBe('Switch repository');
  expect(repo.title).toBe('');
});

it('reaches checkout actions from both names with the sidebar closed, keeping primary clicks for switching', async () => {
  const { container } = render(TopBar, props);
  const repo = container.querySelector('#repo')!;
  const branch = container.querySelector('#current')!;
  await fireEvent.click(repo);
  await fireEvent.click(branch);
  await fireEvent.keyDown(repo, { key: 'F10', shiftKey: true });
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Stash changes…' }));
  expect(props.onaction).toHaveBeenLastCalledWith('save-stash');
  expect(document.activeElement).toBe(repo);
  await fireEvent.contextMenu(branch);
  expect(screen.queryByRole('menuitem', { name: 'Compare with HEAD' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: /Delete/ })).toBeNull();
  await fireEvent.click(screen.getByRole('menuitem', { name: 'Rename branch…' }));
  expect(props.onaction).toHaveBeenLastCalledWith('rename:refs/heads/main');
  expect(document.activeElement).toBe(branch);
  expect(props.onswitch).toHaveBeenCalledOnce();
  expect(props.onbranch).toHaveBeenCalledOnce();
});

it('only offers branch actions with an actual target and explains when stashing is unavailable', async () => {
  store.status!.head = '';
  const { container } = render(TopBar, props);
  await fireEvent.contextMenu(container.querySelector('#current')!);
  expect(screen.queryByRole('menuitem', { name: 'Rename branch…' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Copy commit ID' })).toBeNull();
  await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await fireEvent.contextMenu(container.querySelector('#repo')!);
  const stash = screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Stash changes…' });
  expect(stash.disabled).toBe(true);
  expect(stash.title).toMatch(/first commit/);
});

it('reveals the repository clicked, even if it differs from the current checkout', () => {
  expect(repositoryLocationActions('other', '/other').some(item => item.label.startsWith('Reveal'))).toBe(false);
  const invoke = vi.fn();
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  const reveal = repositoryLocationActions('other', '/other').find(item => item.label.startsWith('Reveal'));
  reveal?.action?.();
  expect(invoke).toHaveBeenCalledWith('reveal_repository', { id: 'other' });
  expect(repositoryLocationActions('other', '/other', true).find(item => item.label.startsWith('Reveal'))?.disabled).toBe(true);
});
