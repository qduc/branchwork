import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import App from '../../../App.svelte';
import { BranchworkClient } from '../../api/client';
import { hasConflictDraft } from '../../stores/conflictDrafts';
import { toolTabs } from '../../stores/toolTabs.svelte';
import { router } from '../../stores/router.svelte';
import { preferences } from '../../stores/preferences.svelte';

const native = new Map<string, (event: { payload: unknown }) => void>();
const saved = [{ id: 'alpha', name: 'Atlas One', path: '/atlas-one' }];
const requests: string[] = [];
let pendingList: Promise<void> | undefined;

beforeEach(() => {
  pendingList = undefined;
  requests.length = 0;
  saved.length = 1;
  vi.stubGlobal('__TAURI__', { event: {
    async listen(name: string, handler: (event: { payload: unknown }) => void) {
      native.set(name, handler);
      return () => native.delete(name);
    },
  } });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', async (path: string) => {
    const url = new URL(path, location.href);
    const repo = url.pathname.split('/')[2];
    const head = repo === 'alpha' ? 'a'.repeat(40) : 'b'.repeat(40);
    const commit = { id: head, parents: [], author: 'A', subject: repo, date: '2026-01-01', refs: '' };
    switch (url.pathname.split('/').at(-1)) {
      case 'workspace': {
        const summary = url.searchParams.get('summary')!;
        requests.push(summary);
        if (summary === '0' && pendingList) await pendingList;
        const entry = saved.find(repo => repo.id === summary);
        return Response.json(entry ? { ...entry, checkedAt: 1 } : { repos: saved, canAdd: true });
      }
      case 'action': return Response.json({ localBranches: ['main'] });
      case 'status': return Response.json({ repo, branch: 'main', head, currentRef: 'refs/heads/main',
        changedCount: 1, stagedCount: 0, unstaged: ['file.txt'], tree: 'index' });
      case 'history': return Response.json({ rows: [commit] });
      case 'files': return Response.json(url.searchParams.get('mode') === 'parents' ? { parents: [], subjects: {} }
        : { files: [{ path: 'file.txt' }], page: 0, pages: 1 });
      case 'patch': return Response.json({ text: '', token: 'snapshot' });
      case 'backups': return Response.json({ backups: [] });
      case 'stashes': return Response.json(url.searchParams.get('op') === 'show'
        ? { files: [] } : [{ id: head, title: 'Saved edits', slot: 'stash@{0}' }]);
      default: return Response.json(url.searchParams.get('op') === 'tree' ? { revision: head, entries: [] } : null);
    }
  });
  preferences.drawerCollapsed = true;
  router.checkout('alpha', 'history');
  render(App);
});

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
  window.dispatchEvent(new PopStateEvent('popstate'));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function command(value: string) {
  await fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, code: 'KeyP', key: 'p' });
  const search = await screen.findByRole('searchbox', { name: 'Find action' });
  await fireEvent.input(search, { target: { value } });
  await fireEvent.keyDown(search, { key: 'Enter' });
}

it('finishes a delayed resolution only in its original checkout when the same file is open elsewhere', async () => {
  await screen.findByText('file.txt');
  const file = 'guide.txt';
  vi.spyOn(BranchworkClient.prototype, 'getActionState').mockResolvedValue({ operation: 'merge', conflicts: [file] });
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue({
    operation: 'merge', file, markerSize: 7, token: 'review', choices: ['edit'],
    worktree: { missing: false, text: 'Unresolved' }, sides: [], sideNames: { ours: 'main', theirs: 'topic' }
  });
  let finish!: () => void;
  vi.spyOn(BranchworkClient.prototype, 'resolveConflict')
    .mockImplementation(() => new Promise(resolve => { finish = () => resolve({}); }));
  async function resolveIn(checkout: string) {
    router.checkout(checkout, 'changes');
    await tick();
    await fireEvent.click(await screen.findByLabelText('Resolve conflict in guide.txt'));
    const area = await screen.findByLabelText('Resolved text');
    await fireEvent.input(area, { target: { value: checkout } });
  }
  await resolveIn('first-merge');
  await fireEvent.click(screen.getByText('Stage resolution'));
  await resolveIn('other-merge');
  finish();
  await screen.findByText('Conflict resolution staged in first-merge.');
  expect(screen.getByRole('group', { name: 'Current checkout' }).textContent).toContain('other-merge');
  expect(toolTabs.active('first-merge')).toBeNull();
  expect(hasConflictDraft('first-merge', file)).toBe(false);
  expect(hasConflictDraft('other-merge', file)).toBe(true);
  expect(screen.getByLabelText('Resolved text')).toHaveProperty('value', 'other-merge');
});

it('clears a stash filter before Escape can leave its editor, even when held', async () => {
  await screen.findByText('file.txt');
  await command('Stashes');
  const search = await screen.findByLabelText('Find stashes');
  await screen.findByText('Saved edits');
  search.focus();
  await fireEvent.input(search, { target: { value: 'draft' } });
  await fireEvent.keyDown(search, { key: 'Escape', isComposing: true });
  const canceled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  canceled.preventDefault();
  await fireEvent(search, canceled);
  expect(search).toHaveProperty('value', 'draft');
  await fireEvent.keyDown(search, { key: 'Escape' });
  await fireEvent.keyDown(search, { key: 'Escape', repeat: true });
  expect(screen.getByText('Saved edits')).toBeTruthy();
  expect(search).toHaveProperty('value', '');
  expect(document.activeElement).toBe(search);
  await fireEvent.keyDown(search, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByLabelText('Find stashes')).toBeNull());
});

it('resumes a view chosen from Find action and restores keyboard navigation in the other checkout', async () => {
  await screen.findByText('file.txt');
  await command('History backups');
  expect(await screen.findByLabelText('Find history backups')).toBe(document.activeElement);
  router.checkout('beta');
  await waitFor(() => expect(document.activeElement?.matches('.commit-row.selected')).toBe(true));
  router.checkout('alpha');
  expect(await screen.findByLabelText('Find history backups')).toBe(document.activeElement);
  router.checkout('beta', 'changes');
  await waitFor(() => expect(document.activeElement?.matches('.changed-file.selected')).toBe(true));
});

it('returns to an interrupted draft or search instead of putting Space on a staging action', async () => {
  await screen.findByText('file.txt');
  await command('Commit');
  const draft = await screen.findByLabelText('Commit message') as HTMLTextAreaElement;
  await waitFor(() => expect(document.activeElement).toBe(draft));
  await fireEvent.input(draft, { target: { value: 'Adjust routes', selectionStart: 6, selectionEnd: 6 } });
  const roundTrip = async () => {
    router.checkout('beta', 'history');
    await waitFor(() => expect(document.activeElement?.matches('.commit-row.selected')).toBe(true));
    router.checkout('alpha');
  };
  await roundTrip();
  await waitFor(() => expect(document.activeElement?.id).toBe('msg'));
  expect(document.activeElement).toMatchObject({ value: 'Adjust routes', selectionStart: 6, selectionEnd: 6 });

  const search = screen.getByLabelText('Find changed files');
  search.focus();
  await fireEvent.input(search, { target: { value: 'file' } });
  await roundTrip();
  await waitFor(() => expect(document.activeElement?.id).toBe('changedFileSearch'));
  expect(document.activeElement).toMatchObject({ value: 'file' });
  await fireEvent.input(document.activeElement!, { target: { value: '' } });
  document.querySelector<HTMLElement>('.changed-file.selected')!.focus();
  await roundTrip();
  await waitFor(() => expect(document.activeElement?.matches('.changed-file.selected')).toBe(true));
});

it('does not turn focus restoration into a new file selection that deletes Forward history', async () => {
  await screen.findByText('file.txt');
  await command('Browse revision tree');
  await screen.findByRole('tab', { name: 'Files at HEAD' });
  router.checkout('beta');
  await waitFor(() => expect(screen.queryByRole('tab')).toBeNull());
  router.back();
  await screen.findByRole('tab', { name: 'Files at HEAD' });
  await screen.findByText('file.txt');
  router.back();
  await waitFor(() => expect(document.activeElement?.matches('.commit-row.selected')).toBe(true));
  expect(document.querySelector('.commit-files [aria-current=true]')).toBeNull();
  router.forward();
  await screen.findByRole('tab', { name: 'Files at HEAD' });
  router.forward();
  await waitFor(() => expect(router.route).toMatchObject({ checkoutId: 'beta' }));
});

async function chooseRepository(query: string) {
  const input = await screen.findByRole('combobox', { name: 'Search saved repositories' });
  await fireEvent.input(input, { target: { value: query } });
  await fireEvent.keyDown(input, { key: 'Enter' });
}

it('switches both ways after a native open, resuming the draft and the review without rescanning saved checkouts', async () => {
  await screen.findByText('file.txt');
  await command('Commit');
  const draft = await screen.findByLabelText('Commit message');
  await fireEvent.input(draft, { target: { value: 'In progress' } });
  saved.push({ id: 'beta', name: 'Atlas Two', path: '/atlas-two' });
  let finishList!: () => void;
  pendingList = new Promise(resolve => { finishList = resolve; });
  native.get('branchwork://open-repository')!({ payload: 'beta' });
  await waitFor(() => expect(document.activeElement?.matches('.commit-row.selected')).toBe(true));
  await command('Browse revision tree');
  const tab = await screen.findByRole('tab', { name: 'Files at HEAD' });
  await fireEvent.keyDown(tab, { ctrlKey: true, key: 'k' });
  await chooseRepository('one');
  await waitFor(() => expect(document.activeElement).toMatchObject({ id: 'msg', value: 'In progress' }));
  // The list may arrive after we have already switched back to the draft.
  finishList();
  await waitFor(() => expect(requests).toContain('beta'));
  expect(router.route).toMatchObject({ checkoutId: 'alpha' });
  native.get('branchwork://switch-repository')!({ payload: null });
  await chooseRepository('two');
  await screen.findByRole('tab', { name: 'Files at HEAD' });
  native.get('branchwork://open-repository')!({ payload: 'alpha' });
  await screen.findByDisplayValue('In progress');
  expect(requests).toEqual(['0', 'alpha', '0', 'beta']);
});

it('ignores cancelled opens and keeps a pending switch in control when a native open arrives', async () => {
  await screen.findByText('file.txt');
  const open = native.get('branchwork://open-repository')!;
  open({ payload: null });
  await tick();
  expect(screen.queryByRole('dialog')).toBeNull();
  native.get('branchwork://switch-repository')!({ payload: 'beta' });
  const input = await screen.findByRole('combobox', { name: 'Search saved repositories' });
  saved.push({ id: 'beta', name: 'Atlas Two', path: '/atlas-two' });
  open({ payload: 'beta' });
  await screen.findByRole('option', { name: /Atlas Two/ });
  await fireEvent.keyDown(input, { key: 'Escape' });
  expect(router.route).toMatchObject({ checkoutId: 'alpha' });
  expect(requests).toEqual(['0', 'alpha', '0', 'beta']);
});

it('leaves Option+Arrow to Apple text fields while retaining history navigation outside them', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  const back = vi.spyOn(router, 'back').mockImplementation(() => {});
  const forward = vi.spyOn(router, 'forward').mockImplementation(() => {});
  await screen.findByText('file.txt');
  await command('Commit');
  const draft = await screen.findByLabelText('Commit message');
  expect(await fireEvent.keyDown(draft, { key: 'ArrowLeft', altKey: true })).toBe(true);
  expect(await fireEvent.keyDown(screen.getByLabelText('Find changed files'), { key: 'ArrowRight', altKey: true })).toBe(true);
  expect(back).not.toHaveBeenCalled();
  expect(forward).not.toHaveBeenCalled();
  await fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
  expect(back).toHaveBeenCalledOnce();
});
