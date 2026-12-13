import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from '../../api/client';
import { checkoutStore } from '../../stores/checkout.svelte';
import { router } from '../../stores/router.svelte';
import { toolTabs } from '../../stores/toolTabs.svelte';
import { hasConflictDraft, pruneConflictDrafts, saveConflictDraft } from '../../stores/conflictDrafts';
import RecoveryPanel from './RecoveryPanel.svelte';
import OperationBanners from './OperationBanners.svelte';

const paused = (conflicts: string[]) => ({
  operation: 'rebase', conflicts, rebasing: 'topic',
  recovery: { stamp: 'paused-step', token: 'review', continue: !conflicts.length, skip: true, abort: true },
});

beforeEach(() => {
  checkoutStore.id = 'recovery-test';
  vi.spyOn(checkoutStore, 'refreshAfterOperation').mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  pruneConflictDrafts(checkoutStore.id, {});
  vi.restoreAllMocks();
  checkoutStore.id = '';
  checkoutStore.status = null;
  checkoutStore.action = null;
  router.route = { page: 'workspace' };
});

it('describes the full index before committing a merge on the reviewed destination', async () => {
  checkoutStore.status = { branch: 'previous', root: '/demo', repo: 'Demo', changedCount: 2, stagedCount: 0, trackedChanges: true };
  const state = {
    operation: 'merge', conflicts: [], currentRef: 'refs/heads/release/next', head: '1234567890abcdef',
    recovery: { token: 'merge-review', continue: true, skip: false, abort: true,
      paths: ['mixed.txt', 'unstaged.txt'], staged: ['mixed.txt'],
      mergeHeads: [{ oid: 'abcdef1234567890', branch: 'topic' }, { oid: '456789123456abcd', branch: null }] },
  };
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValueOnce(state).mockResolvedValueOnce({ ok: true });
  render(RecoveryPanel, { onaction: vi.fn() });
  const commit = await screen.findByRole('button', { name: 'Commit merge' });
  expect(document.activeElement).toBe(commit);
  expect(screen.getByRole('heading', { name: 'Finish merge' })).toBeTruthy();
  expect(screen.getByText('release/next').parentElement?.textContent).toContain('Demo · Merging into release/next');
  expect(screen.getByText('abcdef123456').parentElement?.textContent).toContain('Incoming abcdef123456 · topic at review');
  expect(screen.getByText('456789123456').parentElement?.textContent).toBe('Incoming 456789123456');
  expect(screen.getByText('456789123456').title).toBe('456789123456abcd');
  expect(screen.getByText(/merge commit includes all staged changes and excludes unstaged edits/)).toBeTruthy();
  await fireEvent.click(screen.getByText('1 staged file'));
  expect(screen.getByRole('list', { name: 'Staged files' }).textContent).toBe('mixed.txt');
  expect(screen.queryByText('unstaged.txt')).toBeNull();
  await fireEvent.click(commit);
  expect(run).toHaveBeenLastCalledWith('recover', { decision: 'continue', token: 'merge-review' }, '');
});

it('explains why a merge commit is available with an unchanged index', async () => {
  vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue({
    operation: 'merge', conflicts: [], currentRef: 'refs/heads/main',
    recovery: { token: 'review', continue: true, staged: [], paths: ['local.txt'] },
  });
  render(RecoveryPanel, { onaction: vi.fn() });
  expect(await screen.findByRole('button', { name: 'Commit merge' })).toHaveProperty('disabled', false);
  expect(screen.getByText('The staged result matches the current commit. Git will still create a merge commit and leave unstaged edits out.')).toBeTruthy();
  expect(screen.queryByText('local.txt')).toBeNull();
});

it('keeps merge commit blocked for conflicts and identifies a detached target', async () => {
  const state = {
    operation: 'merge', conflicts: ['one'], currentRef: '', head: '1234567890abcdef',
    recovery: { token: 'review', continue: false, skip: false, abort: true },
  };
  vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue(state);
  render(RecoveryPanel, { onaction: vi.fn() });
  expect(await screen.findByRole('button', { name: 'Commit merge' })).toHaveProperty('disabled', true);
  expect(screen.getByText('Detached HEAD · 1234567890ab')).toBeTruthy();
  expect(screen.queryByText(/merge commit includes/)).toBeNull();
});

it('keeps the operation visible and only offers Review recovery from other views', async () => {
  checkoutStore.action = { operation: 'merge', conflicts: [] };
  router.route = { page: 'checkout', checkoutId: checkoutStore.id, initialView: 'recovery' };
  render(OperationBanners, { onaction: vi.fn() });
  expect(screen.getByText('Merge in progress')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Review recovery' })).toBeNull();
  router.route = { ...router.route, initialView: 'changes' };
  expect(await screen.findByRole('button', { name: 'Review recovery' })).toBeTruthy();
});

it('marks interrupted drafts and clears them only after a confirmed abort succeeds', async () => {
  const checkout = checkoutStore.id;
  saveConflictDraft(checkout, {
    file: 'notes', operation: 'rebase', token: 'old', sides: [], sideNames: { ours: '', theirs: '' },
    markerSize: 7, choices: ['edit'], worktree: { missing: false, text: 'conflict' }
  }, 'paused-step', 'old', 'draft', 0);
  vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValueOnce(paused(['notes'])).mockResolvedValueOnce({ ok: true });
  render(RecoveryPanel, { onaction: vi.fn() });
  await screen.findByRole('button', { name: 'notes Resume draft…' });
  await fireEvent.click(screen.getByRole('button', { name: 'Abort…' }));
  expect(screen.getByText(/discards unstaged conflict drafts/)).toBeTruthy();
  expect(hasConflictDraft(checkout, 'notes')).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: 'Abort' }));
  await waitFor(() => expect(hasConflictDraft(checkout, 'notes')).toBe(false));
});

it('shows conflicts in place and resolves each file from its row', async () => {
  vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue(paused(['src/a.ts']));
  const onaction = vi.fn();
  render(RecoveryPanel, { onaction });
  expect(await screen.findByText('Resolve 1 file to continue')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', true);
  await fireEvent.click(screen.getByRole('button', { name: 'src/a.ts Resolve…' }));
  expect(onaction).toHaveBeenCalledWith('conflict:src/a.ts');
});

it('continues directly but asks before abort discards resolutions', async () => {
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockImplementation(async (op: string) =>
    (op === 'state' ? paused([]) : { ok: true }) as never);
  render(RecoveryPanel, { onaction: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Abort…' }));
  expect(run.mock.calls.filter(([op]) => op === 'recover')).toEqual([]);
  expect(screen.getByRole('dialog', { name: 'Abort rebase' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(run).toHaveBeenCalledWith('recover', { decision: 'continue', token: 'review' }, ''));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('lists the tracked changes at risk and retires an open confirmation when its snapshot changes', async () => {
  const state = paused(['one.txt']);
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue({
    ...state, recovery: { ...state.recovery, paths: ['one.txt', 'other.txt'], stopped: 'abc123' }
  });
  render(RecoveryPanel, { onaction: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Skip commit…' }));
  const confirmation = screen.getByRole('dialog', { name: 'Skip commit' });
  expect(confirmation.textContent).toContain('other.txt');
  expect(confirmation.textContent).toContain('topic · abc123');
  run.mockResolvedValue({ ...state, recovery: { ...state.recovery, token: 'changed' } });
  checkoutStore.action = { operation: 'rebase', conflicts: ['one.txt'] };
  await screen.findByText('The operation or files changed. Check again before confirming.');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(run.mock.calls.filter(([op]) => op === 'recover')).toHaveLength(0);
  await fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await screen.findByRole('button', { name: 'Skip commit…' });
});

it('requires a fresh review after Git rejects a recovery request', async () => {
  const ready = paused([]);
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction')
    .mockResolvedValueOnce(ready)
    .mockRejectedValueOnce(new Error('The operation changed'))
    .mockResolvedValueOnce({ ...ready, recovery: { ...ready.recovery, token: 'new' } })
    .mockResolvedValueOnce({ ok: true });
  render(RecoveryPanel, { onaction: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  await screen.findByText('The operation changed');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Check again' }));
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(run).toHaveBeenLastCalledWith('recover', { decision: 'continue', token: 'new' }, '');
});

it('keeps a pending recovery and its failure on the reviewed checkout until a fresh check', async () => {
  let fail!: (reason: Error) => void;
  const pending = new Promise<never>((_, reject) => { fail = reject; });
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockImplementation(async (op: string) =>
    op === 'state' ? paused([]) as never : pending);
  function show(id: string) {
    cleanup();
    checkoutStore.id = id;
    render(RecoveryPanel, { onaction: vi.fn() });
  }
  show('recover-origin');
  await fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  show('recover-other');
  expect(await screen.findByRole('button', { name: 'Continue' })).toHaveProperty('disabled', false);
  show('recover-origin');
  expect(await screen.findByRole('button', { name: 'Working…' })).toHaveProperty('disabled', true);
  show('recover-other');
  fail(new Error('Commit hook refused'));
  await screen.findByRole('button', { name: 'Continue' });
  expect(screen.queryByText('Commit hook refused')).toBeNull();
  show('recover-origin');
  await screen.findByText('Commit hook refused');
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await screen.findByRole('button', { name: 'Continue' });
  expect(run.mock.calls.filter(([op]) => op === 'recover')).toHaveLength(1);
});

it('moves focus from Review recovery into the first conflict while keeping a later focus choice', async () => {
  checkoutStore.action = paused(['file.txt']);
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue(paused(['file.txt']));
  render(OperationBanners, { onaction: vi.fn() });
  const opener = screen.getByRole('button', { name: 'Review recovery' });
  opener.focus();
  const view = render(RecoveryPanel, { onaction: vi.fn() });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'file.txt Resolve…' })));
  await view.unmount();

  let finish!: (value: ReturnType<typeof paused>) => void;
  run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  opener.focus();
  render(RecoveryPanel, { onaction: vi.fn() });
  const elsewhere = document.body.appendChild(document.createElement('button'));
  elsewhere.focus();
  finish(paused([]));
  await screen.findByRole('button', { name: 'Continue' });
  expect(document.activeElement).toBe(elsewhere);
  elsewhere.remove();
});

it('follows the resolved row, then Continue, when conflicts leave the list', async () => {
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue(paused(['one', 'two']));
  render(RecoveryPanel, { onaction: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'one Resolve…' }));
  run.mockResolvedValue(paused(['two']));
  checkoutStore.action = paused(['two']);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'two Resolve…' })));
  await fireEvent.click(screen.getByRole('button', { name: 'two Resolve…' }));
  run.mockResolvedValue(paused([]));
  checkoutStore.action = paused([]);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue' })));
});

it('remembers the open conflict when the recovery list remounts after switching repositories', async () => {
  const id = checkoutStore.id;
  toolTabs.open(id, { kind: 'conflict', file: 'two' });
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue(paused(['one', 'two', 'three']));
  const panel = document.body.appendChild(document.createElement('div'));
  panel.setAttribute('inert', '');
  render(RecoveryPanel, { target: panel, props: { onaction: vi.fn() } });
  await screen.findByText('two');
  panel.removeAttribute('inert');
  toolTabs.close(id, toolTabs.active(id)!.key);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'two Resolve…' })));
  run.mockResolvedValue(paused(['one', 'three']));
  checkoutStore.action = paused(['one', 'three']);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'three Resolve…' })));
  panel.remove();
});

it('explains a rebase on a detached checkout without offering to create a branch', async () => {
  checkoutStore.status = { branch: 'Detached HEAD', root: '/demo', repo: 'Demo', changedCount: 2, stagedCount: 0, trackedChanges: true };
  checkoutStore.action = paused(['one', 'two']);
  render(OperationBanners, { onaction: vi.fn() });
  expect(screen.getByRole('status').textContent).toBe('Rebase in progress on topic · 2 conflicted files');
  expect(screen.getByText('topic').title).toBe('topic');
  expect(screen.queryByRole('button', { name: 'Create branch' })).toBeNull();
  checkoutStore.action = null;
  expect(await screen.findByRole('button', { name: 'Create branch' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Detached HEAD');
});
