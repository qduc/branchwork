import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from '../api/client';
import { checkoutStore } from '../stores/checkout.svelte';
import { loadComparison } from '../git/comparison';
import CompareRevisionsModal from './CompareRevisionsModal.svelte';

const from = 'a'.repeat(40);
const base = 'b'.repeat(40);
const to = 'c'.repeat(40);
const files = [{ path: 'second.txt', status: 'R100', oldPath: 'old.txt' }, { path: 'first.txt', status: 'M' }];
const result = { from, to, base, files };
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

it('compares an invoked branch with HEAD as a diff tab on the first changed file', async () => {
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare').mockResolvedValue({ ...result, base: from });
  const entry = await loadComparison(checkoutStore.id, { from: 'HEAD', to: 'origin/topic', base: 'tip' });
  expect(compare).toHaveBeenCalledWith({ from: 'HEAD', to: 'origin/topic', mode: 'files', base: 'tip' });
  expect(entry).toEqual({ id: to, base: from, file: 'second.txt', oldPath: 'old.txt', labels: ['HEAD', 'origin/topic'] });

  compare.mockResolvedValue({ ...result, files: [] });
  expect(await loadComparison(checkoutStore.id, { from: 'HEAD', to: 'main', base: 'tip' }), 'Identical revisions open no tab').toBeNull();
});

it('starts at the selected commit and opens the comparison tab when submitted', async () => {
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare').mockResolvedValue({ ...result, base: from });
  const onopen = vi.fn();
  render(CompareRevisionsModal, { open: true, onopen });
  expect(screen.getByLabelText<HTMLInputElement>('From').value).toBe('HEAD');
  expect(screen.getByLabelText<HTMLInputElement>('To').value).toBe(to);
  await fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  await vi.waitFor(() => expect(onopen).toHaveBeenCalledOnce());
  expect(compare).toHaveBeenCalledWith({ from: 'HEAD', to, mode: 'files', base: 'tip' });
  expect(onopen.mock.calls[0][0]).toMatchObject({ id: to, base: from, labels: ['HEAD', to.slice(0, 12)] });
  expect(screen.queryByRole('dialog'), 'The popover closes once the tab opens').toBeNull();
});

it('starts a general comparison at the first parent when the selected commit is HEAD', async () => {
  checkoutStore.status = { repo: 'demo', root: '/', branch: 'main', head: to, changedCount: 0, stagedCount: 0, trackedChanges: false };
  checkoutStore.activeCommit!.parents = [from, base];
  render(CompareRevisionsModal, { open: true, onopen: vi.fn() });
  expect(screen.getByLabelText<HTMLInputElement>('From').value).toBe(from);
});

it('labels a merge-base comparison and stays open when the revisions do not differ', async () => {
  const compare = vi.spyOn(BranchworkClient.prototype, 'compare')
    .mockResolvedValueOnce({ ...result, files: [] })
    .mockResolvedValueOnce(result);
  const onopen = vi.fn();
  render(CompareRevisionsModal, { open: true, onopen });
  await fireEvent.input(screen.getByLabelText('From'), { target: { value: 'main' } });
  await fireEvent.input(screen.getByLabelText('To'), { target: { value: 'origin/topic' } });
  await fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'merge-base' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  expect(await screen.findByText('No differences')).toBeTruthy();
  expect(onopen).not.toHaveBeenCalled();

  await fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  await vi.waitFor(() => expect(onopen).toHaveBeenCalledOnce());
  expect(compare).toHaveBeenLastCalledWith({ from: 'main', to: 'origin/topic', mode: 'files', base: 'merge-base' });
  expect(onopen.mock.calls[0][0]).toMatchObject({ base, labels: [`Merge base ${base.slice(0, 12)}`, 'origin/topic'] });
});

it('remembers the submitted comparison per checkout and ignores a response from before a checkout change', async () => {
  const late = pending<typeof result>();
  vi.spyOn(BranchworkClient.prototype, 'compare').mockReturnValueOnce(late.promise);
  const onopen = vi.fn();
  const original = checkoutStore.id;
  const first = render(CompareRevisionsModal, { open: true, onopen });
  await fireEvent.input(screen.getByLabelText('From'), { target: { value: 'main' } });
  await fireEvent.input(screen.getByLabelText('To'), { target: { value: 'topic' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  checkoutStore.id = 'interruption-checkout';
  await tick();
  late.resolve(result);
  await tick();
  expect(onopen, 'A comparison from the previous checkout opens no tab').not.toHaveBeenCalled();
  await first.unmount();

  checkoutStore.id = original;
  render(CompareRevisionsModal, { open: true, onopen });
  expect(screen.getByLabelText<HTMLInputElement>('From').value).toBe('main');
  expect(screen.getByLabelText<HTMLInputElement>('To').value).toBe('topic');
});
