import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from '../../api/client';
import { hasConflictDraft, pruneConflictDrafts } from '../../stores/conflictDrafts';
import { toasts } from '../../stores/toast.svelte';
import { checkoutStore } from '../../stores/checkout.svelte';
import { workspaceStore } from '../../stores/workspace.svelte';
import type { ConflictDetails } from '../../types/git';
import ConflictTab from './ConflictTab.svelte';

const block = (name: string) => `<<<<<<< HEAD\r\n${name} ours\r\n=======\r\n${name} theirs\r\n>>>>>>> topic\r\n`;
const text = block('First') + 'middle\r\n' + block('Second') + 'more\r\n' + block('Third');
const review: ConflictDetails = {
  operation: 'rebase', markerSize: 7, file: 'guide.txt', token: 'snapshot',
  choices: ['worktree', 'ours', 'theirs', 'edit'], worktree: { missing: false, text },
  sides: [], sideNames: { ours: '123456', theirs: 'abcdef · Change guide' }
};
const button = (name: string) => screen.getByRole('button', { name });
const editor = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Resolved text' });
const open = () => render(ConflictTab, { checkoutId: 'conflict-test', file: review.file, onclose: vi.fn() });

afterEach(() => {
  cleanup();
  checkoutStore.id = '';
  workspaceStore.repos = [];
  pruneConflictDrafts('conflict-test', {});
  vi.restoreAllMocks();
});

it('names the distinguishing checkout folder in a delayed failure after switching to a namesake', async () => {
  checkoutStore.id = 'conflict-test';
  workspaceStore.repos = ['first', 'other'].map((folder, i) => ({
    id: i ? 'another' : 'conflict-test', name: 'cards', path: `/projects/${folder}/cards`,
    branch: 'main', changed: 1, ahead: null, behind: null, operation: 'merge', error: null,
    tracking: null, progress: null, checkedAt: null,
  }));
  const notify = vi.spyOn(toasts, 'notify');
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(review);
  let fail!: () => void;
  vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockImplementationOnce(
    () => new Promise((_, reject) => { fail = () => reject(new Error('File changed')); }));
  const initial = open();
  await fireEvent.input(await editor(), { target: { value: 'First draft' } });
  await fireEvent.click(button('Stage resolution'));
  initial.unmount();
  checkoutStore.id = 'another';
  fail();
  await waitFor(() => expect(notify).toHaveBeenCalledWith(
    'Could not stage conflict resolution in …/first/cards.', 'error', 'guide.txt — File changed'));
});

it('keeps a pending resolution read-only across remounts and finishes the current tab only', async () => {
  const read = vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(review);
  let finish!: () => void;
  const stage = vi.spyOn(BranchworkClient.prototype, 'resolveConflict')
    .mockImplementation(() => new Promise(resolve => { finish = () => resolve({}); }));
  const original = vi.fn();
  const initial = render(ConflictTab, { checkoutId: 'conflict-test', file: review.file, onclose: original });
  await fireEvent.input(await editor(), { target: { value: 'Submitted' } });
  await fireEvent.click(button('Stage resolution'));
  initial.unmount();
  const other = render(ConflictTab, { checkoutId: 'another', file: review.file, onclose: vi.fn() });
  expect((await editor()).disabled).toBe(false);
  other.unmount();
  const resumed = open();
  await screen.findByText('Staging resolution…');
  resumed.unmount();
  const latest = vi.fn();
  render(ConflictTab, { checkoutId: 'conflict-test', file: review.file, onclose: latest });
  await screen.findByText('Staging resolution…');
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.queryByLabelText('Resolved text')).toBeNull();
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  finish();
  await waitFor(() => expect(latest).toHaveBeenCalledOnce());
  expect(original).not.toHaveBeenCalled();
  expect(stage).toHaveBeenCalledOnce();
  expect(hasConflictDraft('conflict-test', review.file)).toBe(false);
});

it.each([true, false])('reports a late failure and revalidates the draft before retry, remounted=%s', async resumed => {
  const changed = { ...review, token: 'outside', worktree: { missing: false, text: 'Outside change' } };
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValueOnce(review).mockResolvedValue(changed);
  const notify = vi.spyOn(toasts, 'notify');
  let fail!: () => void;
  const stage = vi.spyOn(BranchworkClient.prototype, 'resolveConflict')
    .mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error('Stale resolution')); }))
    .mockResolvedValue({});
  const initial = open();
  await fireEvent.input(await editor(), { target: { value: 'My changes' } });
  await fireEvent.click(button('Stage resolution'));
  initial.unmount();
  if (resumed) open();
  fail();
  if (resumed) {
    await screen.findByText('Stale resolution');
    expect(notify).not.toHaveBeenCalled();
    await fireEvent.click(button('Reload conflict review'));
  } else {
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Could not stage conflict resolution.', 'error',
      'conflict-test · guide.txt — Stale resolution'));
    open();
  }
  expect((await editor()).value).toBe('My changes');
  expect(screen.getByText('Outside change')).toBeTruthy();
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  await fireEvent.click(button('Keep my draft'));
  await fireEvent.click(button('Stage resolution'));
  expect(stage).toHaveBeenCalledTimes(2);
  expect(stage).toHaveBeenLastCalledWith(changed, 'edit', 'My changes');
  expect(hasConflictDraft('conflict-test', review.file)).toBe(false);
});

it('resumes only this checkout’s draft, never a marker acknowledgement, and retires it after staging', async () => {
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(review);
  const resolve = vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockResolvedValue({});
  const initial = open();
  await editor();
  await fireEvent.click(button('Keep both'));
  await fireEvent.click(screen.getByRole('checkbox'));
  expect(button('Stage with markers')).toHaveProperty('disabled', false);
  initial.unmount();
  const other = render(ConflictTab, { checkoutId: 'another', file: review.file, onclose: vi.fn() });
  expect((await editor()).value).toContain('<<<<<<< HEAD\nFirst');
  other.unmount();

  open();
  const area = await editor();
  expect(area.value).toMatch(/^First ours\nFirst theirs/);
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  await fireEvent.input(area, { target: { value: 'Combined' } });
  await fireEvent.click(button('Stage resolution'));
  expect(resolve).toHaveBeenCalledWith(review, 'edit', 'Combined');
  expect(hasConflictDraft('conflict-test', review.file)).toBe(false);
});

it('warns before staging markers and withdraws that choice after editing the text', async () => {
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(review);
  const resolve = vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockResolvedValue({});
  open();
  const area = await editor();
  const allow = screen.getByRole('checkbox', { name: /remaining conflict markers/ });
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  await fireEvent.click(allow);
  expect(button('Stage with markers').classList.contains('danger')).toBe(true);
  await fireEvent.input(area, { target: { value: area.value + 'extra text' } });
  expect(allow).toHaveProperty('checked', false);
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  expect(resolve).not.toHaveBeenCalled();
  await fireEvent.click(allow);
  await fireEvent.click(button('Stage with markers'));
  expect(resolve).toHaveBeenCalledWith(review, 'edit', text + 'extra text');
});

it('requires a fresh choice before staging a draft over an outside edit, even after another reopen', async () => {
  const fresh = { ...review, token: 'updated', worktree: { missing: false, text: 'Outside edit' } };
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValueOnce(review).mockResolvedValue(fresh);
  const resolve = vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockResolvedValue({});
  const initial = open();
  await fireEvent.input(await editor(), { target: { value: 'Mine' } });
  initial.unmount();
  const changed = open();
  expect((await editor()).value).toBe('Mine');
  expect(screen.getByText('Outside edit')).toBeTruthy();
  await fireEvent.input(await editor(), { target: { value: 'Combined' } });
  changed.unmount();
  open();
  expect((await editor()).value).toBe('Combined');
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  expect(resolve).not.toHaveBeenCalled();
  await fireEvent.click(button('Keep my draft'));
  await fireEvent.click(button('Stage resolution'));
  expect(resolve).toHaveBeenCalledWith(fresh, 'edit', 'Combined');
});

it('discards drafts when either the conflict sides or the operation has been replaced', async () => {
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValueOnce(review)
    .mockResolvedValue({ ...review, token: 'changed', sides: [{ stage: 2, oid: 'new', text: 'other', available: true }] });
  const initial = open();
  await fireEvent.input(await editor(), { target: { value: 'Old draft' } });
  initial.unmount();
  open();
  const area = await editor();
  expect(area.value).toContain('First ours');
  await fireEvent.input(area, { target: { value: 'New draft' } });
  pruneConflictDrafts('conflict-test', { operation: 'rebase', conflicts: [review.file] });
  expect(hasConflictDraft('conflict-test', review.file)).toBe(true);
  pruneConflictDrafts('conflict-test', { operation: 'merge', conflicts: [review.file] });
  expect(hasConflictDraft('conflict-test', review.file)).toBe(false);
});

it('shows and selects the targeted block, then follows the next one without changing CRLF', async () => {
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(review);
  const resolve = vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockResolvedValue({});
  open();
  const area = await editor();
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  await fireEvent.click(button('Next conflict'));
  const active = within(screen.getByRole('region', { name: 'Current conflict' }));
  expect(active.getByText('Second ours')).toBeTruthy();
  expect(active.getByText('Second theirs')).toBeTruthy();
  expect(active.getByText(review.sideNames.theirs)).toBeTruthy();
  expect(area.value.slice(area.selectionStart, area.selectionEnd)).toEqual(block('Second').replaceAll('\r\n', '\n'));
  await fireEvent.click(button('Keep Theirs'));
  expect(active.getByText('Third ours')).toBeTruthy();
  await fireEvent.click(button('Keep both'));
  await fireEvent.click(button('Keep Ours'));
  expect(resolve).not.toHaveBeenCalled();
  await fireEvent.click(button('Stage resolution'));
  expect(resolve).toHaveBeenCalledWith(review, 'edit', 'First ours\r\nmiddle\r\nSecond theirs\r\nmore\r\nThird ours\r\nThird theirs\r\n');
});

it('loads actual working text after an initial read failure, then keeps an edited draft on stale staging', async () => {
  vi.spyOn(BranchworkClient.prototype, 'getConflict')
    .mockRejectedValueOnce(new Error('Read failed'))
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce({ ...review, token: 'fresh', worktree: { missing: false, text: 'External edit' } });
  const resolve = vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockRejectedValueOnce(new Error('Stale file'));
  open();
  await screen.findByText('Read failed');
  await fireEvent.click(button('Reload conflict review'));
  const area = await editor();
  expect(area.value).toContain('First ours');
  await fireEvent.input(area, { target: { value: 'My resolution' } });
  await fireEvent.click(button('Stage resolution'));
  await screen.findByText('Stale file');
  expect(button('Stage resolution')).toHaveProperty('disabled', true);
  await fireEvent.click(button('Reload conflict review'));
  await waitFor(async () => expect((await editor()).value).toBe('My resolution'));
  expect(resolve).toHaveBeenCalledTimes(1);
  await fireEvent.click(button('Use current working copy text'));
  expect((await editor()).value).toBe('External edit');
});

it('returns to the last conflict visited within a draft, including the corresponding text', async () => {
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(review);
  const first = open();
  await editor();
  await fireEvent.click(button('Keep both'));
  await fireEvent.click(button('Next conflict'));
  first.unmount();

  open();
  const area = await editor();
  expect(screen.getByText('Conflict 2 of 2')).toBeTruthy();
  expect(area.value.slice(area.selectionStart, area.selectionEnd)).toEqual(block('Third').replaceAll('\r\n', '\n'));
});

it('requires a fresh decision to discard a draft independently of staging remaining markers', async () => {
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(review);
  const resolve = vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockResolvedValue({});
  open();
  await fireEvent.input(await editor(), { target: { value: 'My resolution' } });
  const select = screen.getByRole('combobox', { name: 'Resolution' });
  const change = (value: string) => fireEvent.change(select, { target: { value } });
  const discard = () => screen.getByRole('checkbox', { name: 'Discard my draft when staging' });
  await change('worktree');
  expect(screen.getByLabelText('Working copy').textContent).toEqual(text);
  await fireEvent.click(screen.getByRole('checkbox', { name: /remaining conflict markers/ }));
  expect(button('Stage with markers')).toHaveProperty('disabled', true);
  await fireEvent.click(discard());
  expect(button('Stage with markers')).toHaveProperty('disabled', false);
  await change('ours');
  expect(discard()).toHaveProperty('checked', false);
  await fireEvent.click(button('Stage resolution'));
  expect(resolve).not.toHaveBeenCalled();
  await change('edit');
  expect((await editor()).value).toEqual('My resolution');
  await change('theirs');
  await fireEvent.click(discard());
  await fireEvent.click(button('Stage resolution'));
  expect(resolve).toHaveBeenCalledWith(review, 'theirs', 'My resolution');
  expect(hasConflictDraft('conflict-test', review.file)).toBe(false);
});

it('names a missing working copy as a deletion while retaining the reviewed working-copy target', async () => {
  const missing: ConflictDetails = { ...review, choices: ['worktree', 'ours', 'delete'], worktree: { missing: true, text: null } };
  vi.spyOn(BranchworkClient.prototype, 'getConflict').mockResolvedValue(missing);
  const resolve = vi.spyOn(BranchworkClient.prototype, 'resolveConflict').mockResolvedValue({});
  open();
  const select = await screen.findByRole('combobox', { name: 'Resolution' });
  expect(screen.getByRole('option', { name: 'Stage file deletion' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'Stage working copy' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Accept file deletion' })).toBeNull();
  await fireEvent.change(select, { target: { value: 'worktree' } });
  expect(screen.getByText(/missing from the working copy/)).toBeTruthy();
  expect(resolve).not.toHaveBeenCalled();
  await fireEvent.click(button('Stage deletion'));
  expect(resolve).toHaveBeenCalledWith(missing, 'worktree', '');
});
