import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { BranchworkClient } from '../api/client';
import type { BackupListResponse } from '../types/git';
import AutosquashModal from './AutosquashModal.svelte';
import BatchSeriesModal from './BatchSeriesModal.svelte';
import InteractiveRebaseModal from './InteractiveRebaseModal.svelte';
import ResetModal from './ResetModal.svelte';
import RewriteCommitModal from './RewriteCommitModal.svelte';
import BackupsPanel from '../views/checkout/BackupsPanel.svelte';
import { checkoutStore } from '../stores/checkout.svelte';

const target = '1'.repeat(40);
const head = '2'.repeat(40);
const branch = 'refs/heads/main';
const rows = [target, head].map((id, index) => ({ id, action: 'pick', subject: index ? 'Second' : 'First' }));
const plan = { eligible: true, head, branch, rows };

vi.mock('../stores/checkout.svelte', () => ({
  checkoutStore: {
    id: 'sample',
    status: { repo: 'Sample', branch: 'main', head: '2'.repeat(40) },
    refreshAfterOperation: vi.fn(),
    selectCommit: vi.fn()
  }
}));

afterEach(() => {
  cleanup();
  checkoutStore.activeCommit = null;
  checkoutStore.history = null;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });

it('opens a batch with all the checked IDs and requires fresh review after a rejected write', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ head, currentRef: branch, commits: rows.map(row => ({ oid: row.id, subject: row.subject })) }))
    .mockResolvedValueOnce(new Response('Destination moved', { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  render(BatchSeriesModal, { props: { open: true, target: head + ',' + target } });
  await screen.findByText('Second');
  expect(new URL(fetcher.mock.calls[0][0], location.href).searchParams.get('commits')).toBe(head + ',' + target);
  await fireEvent.click(button('Run series'));
  await screen.findByRole('alert');
  expect(new URL(fetcher.mock.calls[1][0], location.href).searchParams.get('commits')).toBe(target + ',' + head);
  expect(button('Run series')).toHaveProperty('disabled', true);
  expect(button('Review series')).toHaveProperty('disabled', false);
});

it('keeps keyboard focus on the moved commit and applies the displayed order from the original range', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(plan))
    .mockResolvedValueOnce(Response.json({ paused: false }));
  vi.stubGlobal('fetch', fetcher);
  render(InteractiveRebaseModal, { props: { open: true, target } });
  const [, second] = await screen.findAllByRole('listitem');
  const up = within(second).getByRole('button', { name: 'Up' });
  up.focus();
  await fireEvent.click(up);
  expect(screen.getAllByRole('listitem')[0]).toBe(second);
  expect(document.activeElement).toBe(within(second).getByRole('button', { name: 'Down' }));
  await fireEvent.click(button('Apply rebase'));
  expect(new URL(fetcher.mock.calls[1][0], location.href).searchParams.get('ref')).toBe(target);
  expect(fetcher.mock.calls[1][1]?.body).toBe(`pick ${head}\npick ${target}`);
});

it('shows the full autosquash scope before applying a filtered plan', async () => {
  const commits = Array.from({ length: 9 }, (_, index) => ({
    id: String(index).repeat(40), action: index ? 'fixup' : 'pick', subject: 'Change ' + index
  }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...plan, token: 'review', rows: commits })));
  render(AutosquashModal, { props: { open: true, target } });
  await fireEvent.input(await screen.findByLabelText('Find commits in this plan'), { target: { value: 'Change 5' } });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(button('Apply autosquash')).toHaveProperty('disabled', true);
  await fireEvent.click(button('Show all commits'));
  expect(screen.getAllByRole('listitem')).toHaveLength(9);
  expect(button('Apply autosquash')).toHaveProperty('disabled', false);
});

it('recovers a stale reset by issuing a new review of the same target before enabling reset', async () => {
  const preview = { head, branch, target, count: 0, local: [], localCount: 0, changed: [] };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...preview, token: 'old' }))
    .mockResolvedValueOnce(new Response('Checkout changed', { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...preview, token: 'fresh' }))
    .mockResolvedValueOnce(Response.json({ backedUp: true }));
  vi.stubGlobal('fetch', fetcher);
  render(ResetModal, { props: { open: true, target } });
  await waitFor(() => expect(button('Reset checkout')).toHaveProperty('disabled', false));
  await fireEvent.click(button('Reset checkout'));
  await screen.findByRole('alert');
  expect(button('Reset checkout')).toHaveProperty('disabled', true);
  await waitFor(() => expect(document.activeElement).toBe(button('Review again')));
  await fireEvent.click(button('Review again'));
  await waitFor(() => expect(button('Reset checkout')).toHaveProperty('disabled', false));
  expect(document.activeElement).toBe(screen.getByLabelText('Target revision'));
  await fireEvent.click(button('Reset checkout'));
  const last = new URL(fetcher.mock.calls[3][0], location.href).searchParams;
  expect(last.get('ref')).toBe(target);
  expect(last.get('token')).toBe('fresh');
});

it('preserves the proposed message after an interrupted rewrite and explicit re-review', async () => {
  const preview = { ...plan, count: 2, message: 'Original' };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(new Response('Checked-out branch changed', { status: 409 }))
    .mockResolvedValueOnce(Response.json(preview)));
  render(RewriteCommitModal, { props: { open: true, operation: 'reword', target } });
  const input = await screen.findByLabelText('Commit message');
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect(button('Edit commit message')).toHaveProperty('disabled', true);
  await fireEvent.input(input, { target: { value: 'Original\n' } });
  expect(button('Edit commit message')).toHaveProperty('disabled', true);
  await fireEvent.input(input, { target: { value: 'Proposed message' } });
  await fireEvent.click(button('Edit commit message'));
  await waitFor(() => expect(document.activeElement).toBe(button('Review again')));
  await fireEvent.click(button('Review again'));
  expect(await screen.findByLabelText('Commit message')).toHaveProperty('value', 'Proposed message');
  expect(document.activeElement).toBe(screen.getByLabelText('Commit message'));
});

it('shows every commit being combined in order and allows a squash to retain its original message', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ ...plan, count: 2, message: 'Original' }));
  vi.stubGlobal('fetch', fetcher);
  render(RewriteCommitModal, { props: { open: true, operation: 'squash', target } });
  expect(await screen.findByLabelText('Commit message')).toHaveProperty('value', 'Original');
  expect(new URL(fetcher.mock.calls[0][0], location.href).searchParams.get('op')).toBe('squash');
  const list = screen.getByRole('list', { name: 'Commits to combine, oldest first' });
  expect(within(list).getAllByRole('listitem').map(row => row.textContent)).toEqual(
    rows.map(row => row.id.slice(0, 10) + row.subject)
  );
  expect(button('Squash through HEAD')).toHaveProperty('disabled', false);
});

it.each([true, false])('follows the replacement only if visible in the current Log scope (visible=%s)', async visible => {
  const original = { id: target, parents: [], subject: 'Original', author: 'Tester', date: '', refs: 'also-here' };
  const updated = { ...original, id: '3'.repeat(40), subject: 'Edited', refs: '' };
  checkoutStore.activeCommit = original;
  checkoutStore.history = { rows: visible ? [updated, original] : [original], nextCursor: null };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ ...plan, count: 2, message: original.subject }))
    .mockResolvedValueOnce(Response.json({ replacement: updated.id })));
  render(RewriteCommitModal, { props: { open: true, operation: 'reword', target } });
  await fireEvent.input(await screen.findByLabelText('Commit message'), { target: { value: updated.subject } });
  await fireEvent.click(button('Edit commit message'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  if (visible) expect(checkoutStore.selectCommit).toHaveBeenCalledWith(updated);
  else expect(checkoutStore.selectCommit).not.toHaveBeenCalled();
});

function delayedBackups() {
  const replies: Array<(data: BackupListResponse) => void> = [];
  const load = vi.spyOn(BranchworkClient.prototype, 'getBackups')
    .mockImplementation(() => new Promise(resolve => replies.push(resolve)));
  render(BackupsPanel, { onrestore: vi.fn(), onopencommit: vi.fn() });
  const search = screen.getByLabelText('Find history backups');
  return { load, replies, search };
}

it('accepts a search before backups arrive and ignores duplicate submissions and older responses', async () => {
  const { load, replies, search } = delayedBackups();
  await fireEvent.input(search, { target: { value: ' first ' } });
  expect(load).toHaveBeenCalledOnce();
  expect(button('Search')).toHaveProperty('disabled', false);
  await fireEvent.click(button('Search'));
  expect(button('Search')).toHaveProperty('disabled', true);
  await fireEvent.submit(search.closest('form')!);
  await fireEvent.input(search, { target: { value: 'latest' } });
  await fireEvent.click(button('Search'));
  expect(load.mock.calls).toEqual([[0, ''], [0, 'first'], [0, 'latest']]);
  replies[2]({ backups: [] });
  await screen.findByText('No backups match this search.');
  replies[1]({ backups: [{ id: target, subject: 'Old match' }] });
  replies[0]({ backups: [] });
  await tick();
  expect(screen.getByText('No backups match this search.')).toBeTruthy();
  expect(search).toHaveProperty('value', 'latest');
});

it.each(['Show all', 'Escape'])('%s supersedes a pending backup search and keeps restore blocked until ready', async clear => {
  const { load, replies, search } = delayedBackups();
  replies[0]({ backups: [{ id: target, subject: 'Previous' }] });
  await screen.findByText('Previous');
  await fireEvent.input(search, { target: { value: 'missing' } });
  await fireEvent.click(button('Search'));
  expect(button('Reset to this backup…')).toHaveProperty('disabled', true);
  if (clear === 'Escape') await fireEvent.keyDown(search, { key: 'Escape' });
  else await fireEvent.click(button('Show all'));
  expect(load.mock.calls).toEqual([[0, ''], [0, 'missing'], [0, '']]);
  expect(search).toHaveProperty('value', '');
  replies[1]({ backups: [] });
  await tick();
  expect(button('Reset to this backup…')).toHaveProperty('disabled', true);
  replies[2]({ backups: [{ id: target, subject: 'Refreshed' }] });
  await screen.findByText('Refreshed');
  expect(button('Reset to this backup…')).toHaveProperty('disabled', false);
});

it('clears a backup draft locally and returns an applied search to the first unfiltered page', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ backups: [{ id: head, subject: 'Current' }] }))
    .mockResolvedValueOnce(Response.json({ backups: [] }))
    .mockResolvedValueOnce(Response.json({ backups: [{ id: target, subject: 'Previous' }] }));
  vi.stubGlobal('fetch', fetcher);
  render(BackupsPanel, { onrestore: vi.fn(), onopencommit: vi.fn() });
  await screen.findByText('Current tip');
  const search = screen.getByLabelText('Find history backups');
  search.focus();
  await fireEvent.input(search, { target: { value: 'draft' } });
  await fireEvent.keyDown(search, { key: 'Escape' });
  expect(search).toHaveProperty('value', '');
  expect(fetcher).toHaveBeenCalledOnce();
  await fireEvent.input(search, { target: { value: 'absent' } });
  await fireEvent.click(button('Search'));
  await screen.findByText('No backups match this search.');
  search.focus();
  await fireEvent.keyDown(search, { key: 'Escape' });
  await screen.findByText('Previous');
  expect(document.activeElement).toBe(search);
  const params = new URL(fetcher.mock.calls[2][0], location.href).searchParams;
  expect(params.get('page')).toBe('0');
  expect(params.has('q')).toBe(false);
});

it('distinguishes an empty search from an empty backup list and marks the current tip', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ backups: [{ id: head, subject: 'Current' }] }))
    .mockResolvedValueOnce(Response.json({ backups: [] }))
    .mockResolvedValueOnce(Response.json({ backups: [{ id: target, subject: 'Previous' }] }));
  vi.stubGlobal('fetch', fetcher);
  render(BackupsPanel, { onrestore: vi.fn(), onopencommit: vi.fn() });
  await screen.findByText('Current tip');
  expect(screen.queryByRole('button', { name: 'Reset to this backup…' })).toBeNull();
  await fireEvent.input(screen.getByLabelText('Find history backups'), { target: { value: 'absent' } });
  await fireEvent.click(button('Search'));
  await screen.findByText('No backups match this search.');
  await fireEvent.click(button('Show all'));
  await screen.findByText('Previous');
  expect(button('Reset to this backup…')).toHaveProperty('disabled', false);
});
