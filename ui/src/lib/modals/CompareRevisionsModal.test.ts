import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from '../api/client';
import { checkoutStore } from '../stores/checkout.svelte';
import CompareRevisionsModal from './CompareRevisionsModal.svelte';

const from = 'a'.repeat(40);
const base = 'b'.repeat(40);
const to = 'c'.repeat(40);
const files = [{ path: 'first.txt', status: 'M' }, { path: 'second.txt', status: 'R100', oldPath: 'old.txt' }];
const result = { from, to, base, files };
const patch = (text: string) => `diff --git a/file.txt b/file.txt\n@@ -1 +1 @@\n-old text\n+${text}\n`;
let checkout = 0;

function pending<T>() {
  let resolve!: (result: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  checkoutStore.id = `checkout-${++checkout}`;
  checkoutStore.branches = ['main', 'origin/topic'];
  checkoutStore.activeCommit = { id: to, author: '', subject: '', parents: [], date: '', refs: '' };
});

afterEach(() => {
  cleanup();
  checkoutStore.id = '';
  checkoutStore.branches = [];
  checkoutStore.status = null;
  checkoutStore.activeCommit = null;
  vi.restoreAllMocks();
});

it('compares the invoked branch against HEAD and opens the first patch without another click', async () => {
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare').mockResolvedValue({ ...result, base: from });
  const compareFile = vi.spyOn(BranchworkClient.prototype, 'compareFile').mockResolvedValue(patch('first patch'));
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  try {
    render(CompareRevisionsModal, { open: true, initialRef: 'origin/topic' });
    const diff = await screen.findByRole('region', { name: 'File diff' });
    expect(compare).toHaveBeenCalledWith({ from: 'HEAD', to: 'origin/topic', mode: 'files', base: 'tip' });
    expect(compareFile).toHaveBeenCalledWith({ from, to, file: 'first.txt', oldPath: undefined });
    expect(within(diff).getByText('HEAD')).toBeTruthy();
    expect(within(diff).getByText('origin/topic')).toBeTruthy();
    expect(within(diff).queryByRole('button', { name: /stage|discard/i })).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('From revision'));
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  } finally {
    opener.remove();
  }
});

it('starts at the selected commit and ignores a previous file response after keyboard selection', async () => {
  const first = pending<string>();
  const second = pending<string>();
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare').mockResolvedValue({ ...result, base: from });
  const compareFile = vi.spyOn(BranchworkClient.prototype, 'compareFile').mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  render(CompareRevisionsModal, { open: true });
  const row = await screen.findByRole('button', { name: /first\.txt/ });
  expect(compare).toHaveBeenCalledWith({ from: 'HEAD', to, mode: 'files', base: 'tip' });
  row.focus();
  await fireEvent.keyDown(row, { key: 'ArrowDown' });
  const selected = screen.getByRole('button', { name: /second\.txt/ });
  expect(document.activeElement).toBe(selected);
  expect(selected.getAttribute('aria-current')).toBe('true');
  expect(compareFile).toHaveBeenLastCalledWith({ from, to, file: 'second.txt', oldPath: 'old.txt' });
  second.resolve(patch('second patch'));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Diff content' }).textContent).toContain('second patch'));
  first.resolve(patch('stale patch'));
  await tick();
  expect(screen.getByRole('region', { name: 'Diff content' }).textContent).not.toContain('stale patch');
});

it('uses a submitted merge base, ignores older file lists, and clears the comparison on checkout change', async () => {
  const first = pending<typeof result>();
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare')
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ ...result, files: [files[1]] })
    .mockResolvedValueOnce({ ...result, files: [] });
  const compareFile = vi.spyOn(BranchworkClient.prototype, 'compareFile').mockResolvedValue(patch('second patch'));
  render(CompareRevisionsModal, { open: true });
  await fireEvent.input(screen.getByLabelText('From revision'), { target: { value: 'main' } });
  await fireEvent.input(screen.getByLabelText('To revision'), { target: { value: 'origin/topic' } });
  await fireEvent.change(screen.getByLabelText('Comparison base'), { target: { value: 'merge-base' } });
  await fireEvent.submit(screen.getByRole('button', { name: 'Load changed files' }).closest('form')!);
  expect(compare).toHaveBeenLastCalledWith({ from: 'main', to: 'origin/topic', mode: 'files', base: 'merge-base' });
  expect(compareFile).toHaveBeenCalledWith({ from: base, to, file: 'second.txt', oldPath: 'old.txt' });
  expect(await screen.findByText(`Merge base ${base.slice(0, 12)}`)).toBeTruthy();
  first.resolve(result);
  await tick();
  expect(screen.queryByRole('button', { name: /first\.txt/ })).toBeNull();

  checkoutStore.id = 'second-checkout';
  checkoutStore.status = null;
  checkoutStore.activeCommit = null;
  expect(await screen.findByText('No changed files.')).toBeTruthy();
  expect(compare.mock.contexts.at(-1)).toMatchObject({ checkout: 'second-checkout' });
  expect(compare).toHaveBeenLastCalledWith({ from: 'HEAD', to: 'HEAD', mode: 'files', base: 'tip' });
  expect(screen.queryByRole('region', { name: 'File diff' })).toBeNull();
});

it('starts a general comparison at the first parent when the selected commit is HEAD', async () => {
  checkoutStore.status = { repo: 'demo', root: '/', branch: 'main', head: to, changedCount: 0, stagedCount: 0, trackedChanges: false };
  checkoutStore.activeCommit!.parents = [from, base];
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare').mockResolvedValue({ ...result, files: [] });
  render(CompareRevisionsModal, { open: true });
  await screen.findByText('No changed files.');
  expect(compare).toHaveBeenCalledWith({ from, to, mode: 'files', base: 'tip' });
});

it('remembers the submitted comparison and selected file after switching checkouts, while a new target takes precedence', async () => {
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare').mockResolvedValue(result);
  vi.spyOn(BranchworkClient.prototype, 'compareFile').mockResolvedValue(patch('selected patch'));
  const originalCheckout = checkoutStore.id;
  const modal = render(CompareRevisionsModal, { open: true });
  await fireEvent.input(screen.getByLabelText('From revision'), { target: { value: 'main' } });
  await fireEvent.input(screen.getByLabelText('To revision'), { target: { value: 'topic' } });
  await fireEvent.change(screen.getByLabelText('Comparison base'), { target: { value: 'merge-base' } });
  await fireEvent.submit(screen.getByRole('button', { name: 'Load changed files' }).closest('form')!);
  await fireEvent.click(await screen.findByRole('button', { name: /second\.txt/ }));

  checkoutStore.id = 'interruption-checkout';
  await waitFor(() => expect((compare.mock.contexts.at(-1) as BranchworkClient | undefined)?.checkout).toBe('interruption-checkout'));
  checkoutStore.id = originalCheckout;
  await waitFor(() => expect(screen.getByRole('button', { name: /second\.txt/ }).getAttribute('aria-current')).toBe('true'));
  expect(compare).toHaveBeenLastCalledWith({ from: 'main', to: 'topic', mode: 'files', base: 'merge-base' });
  await modal.unmount();

  render(CompareRevisionsModal, { open: true, initialRef: 'origin/new-target' });
  await waitFor(() => expect(screen.getByRole('region', { name: 'Diff content' }).textContent).toContain('selected patch'));
  expect(compare).toHaveBeenLastCalledWith({ from: 'HEAD', to: 'origin/new-target', mode: 'files', base: 'tip' });
});
