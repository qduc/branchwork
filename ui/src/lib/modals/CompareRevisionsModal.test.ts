import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from '../api/client';
import { checkoutStore } from '../stores/checkout.svelte';
import { loadComparison } from '../git/comparison';
import RevisionReview from './RevisionReview.svelte';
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
  expect(compare).toHaveBeenCalledWith({ from: 'HEAD', to: 'origin/topic', mode: 'files', filePage: 0, base: 'tip' });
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
  expect(compare).toHaveBeenCalledWith({ from: 'HEAD', to, mode: 'files', filePage: 0, base: 'tip' });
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
  expect(screen.getByText(/since the common ancestor\./)).toBeTruthy();
  expect(onopen).not.toHaveBeenCalled();

  await fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  await vi.waitFor(() => expect(onopen).toHaveBeenCalledOnce());
  expect(compare).toHaveBeenLastCalledWith({ from: 'main', to: 'origin/topic', mode: 'files', filePage: 0, base: 'merge-base' });
  expect(onopen.mock.calls[0][0]).toMatchObject({ base, labels: [`Merge base ${base.slice(0, 12)}`, 'origin/topic'] });
});

it('distinguishes identical files from identical history and returns keyboard focus to the target', async () => {
  vi.spyOn(BranchworkClient.prototype, 'compare').mockResolvedValue({ ...result, files: [] });
  vi.spyOn(BranchworkClient.prototype, 'inspect').mockResolvedValue({ leftCount: 0, rightCount: 0 });
  render(CompareRevisionsModal, { open: true, onopen: vi.fn(), onreview: vi.fn() });
  const compare = screen.getByRole('button', { name: 'Compare' });
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('From')));
  screen.getByLabelText('From').blur();
  await fireEvent.click(compare);
  expect(await screen.findByText(/commit histories may still differ/)).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('To'));
  await fireEvent.click(screen.getByRole('button', { name: 'Compare commits' }));
  expect(await screen.findByText('Neither revision has unique commits.')).toBeTruthy();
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

it('discards comparisons when inputs change, and uses the swapped endpoints for commit review', async () => {
  const late = pending<typeof result>();
  vi.spyOn(BranchworkClient.prototype, 'compare').mockReturnValueOnce(late.promise);
  const onopen = vi.fn(), onreview = vi.fn();
  render(CompareRevisionsModal, { open: true, onopen, onreview });
  await fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  await fireEvent.input(screen.getByLabelText('To'), { target: { value: 'origin/topic' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Swap revisions' }));
  expect(screen.getByLabelText<HTMLInputElement>('From').value).toBe('origin/topic');
  expect(screen.getByLabelText<HTMLInputElement>('To').value).toBe('HEAD');
  late.resolve(result);
  await tick();
  expect(onopen).not.toHaveBeenCalled();
  const summary = { from, to, leftCount: 3, rightCount: 2 };
  const inspect = vi.spyOn(BranchworkClient.prototype, 'inspect')
    .mockRejectedValueOnce(new Error('Branch no longer exists.'))
    .mockResolvedValueOnce(summary);
  await fireEvent.click(screen.getByRole('button', { name: 'Compare commits' }));
  expect(await screen.findByText('Branch no longer exists.')).toBeTruthy();
  expect(onreview).not.toHaveBeenCalled();
  await fireEvent.click(screen.getByRole('button', { name: 'Compare commits' }));
  expect(inspect).toHaveBeenCalledWith({ op: 'unique', mode: 'summary', from: 'origin/topic', ref: 'HEAD' });
  expect(onreview).toHaveBeenCalledWith({ kind: 'commits', from: 'origin/topic', to: 'HEAD', summary });
});

it('leads review rows with the filename and keeps F8 on the exact path even for matching basenames', async () => {
  const directory = 'src/routes/internationalization/translations';
  const paths = [`${directory}/en/date.js`, `${directory}/en/numbers.js`, `${directory}/fr/numbers.js`];
  vi.spyOn(BranchworkClient.prototype, 'inspect').mockResolvedValue({ files: paths.map(path => ({ path, status: 'M' })) });
  const patch = vi.spyOn(BranchworkClient.prototype, 'workingFile').mockResolvedValue('@@ -1 +1 @@\n-a\n+b\n');
  render(RevisionReview, { checkout: 'here', local: from, other: from, localLabel: 'main', otherLabel: 'main',
    preferredSide: 'right', filesOnly: { kind: 'working', active: true } });
  const row = await screen.findByRole('button', { name: `M date.js ${directory}/en` });
  expect(row.title).toBe(paths[0]);
  await fireEvent.keyDown(row, { key: 'F8' });
  const second = screen.getByRole('button', { name: `M numbers.js ${directory}/en` });
  expect(document.activeElement).toBe(second);
  await fireEvent.keyDown(second, { key: 'F8' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: `M numbers.js ${directory}/fr` }));
  expect(patch).toHaveBeenLastCalledWith(from, paths[2], expect.any(AbortSignal));
});

it('keeps the selected tracked file on refresh and clears its patch when the working tree matches', async () => {
  const inspect = vi.spyOn(BranchworkClient.prototype, 'inspect')
    .mockResolvedValueOnce({ files })
    .mockResolvedValueOnce({ files })
    .mockResolvedValueOnce({ files: [] });
  const patch = vi.spyOn(BranchworkClient.prototype, 'workingFile')
    .mockImplementation(async (_ref, file) => '@@ -1 +1 @@\n-old\n+' + file + '\n');
  render(RevisionReview, { checkout: 'here', local: from, other: from, localLabel: 'main', otherLabel: 'main',
    preferredSide: 'right', filesOnly: { kind: 'working', active: true } });
  const selected = await screen.findByTitle('old.txt → second.txt');
  expect(patch).toHaveBeenCalledWith(from, 'second.txt', expect.any(AbortSignal));
  await fireEvent.keyDown(selected, { key: 'F8' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /first\.txt/ }));
  await fireEvent.click(screen.getByRole('button', { name: 'Refresh comparison' }));
  await vi.waitFor(() => expect(patch).toHaveBeenCalledTimes(3));
  expect(patch).toHaveBeenLastCalledWith(from, 'first.txt', expect.any(AbortSignal));
  expect(inspect).toHaveBeenLastCalledWith({ op: 'working', mode: 'files', ref: from }, expect.any(AbortSignal));
  await fireEvent.click(screen.getByRole('button', { name: 'Refresh comparison' }));
  expect(await screen.findByText('No tracked differences.')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Diff content' })).toBeNull();
});

it('moves focus across pages of commits and files and keeps every read on the resolved endpoints', async () => {
  const inspect = vi.spyOn(BranchworkClient.prototype, 'inspect').mockImplementation(async params => ({
    rows: [{ id: params.offset ? to : from, subject: params.offset ? 'Earlier' : 'Latest' }],
    nextOffset: params.offset ? null : 100
  }));
  vi.spyOn(BranchworkClient.prototype, 'compare').mockImplementation(async params => ({
    base: from, to, pages: 2, files: params.filePage ? [{ path: 'third.txt', status: 'M' }] : files
  }));
  vi.spyOn(BranchworkClient.prototype, 'compareFile').mockResolvedValue('@@ -1 +1 @@\n-old\n+new\n');
  render(RevisionReview, { checkout: 'here', local: from, other: to, localLabel: 'base', otherLabel: 'tip',
    preferredSide: 'right', counts: { ahead: 0, behind: 150 } });
  await fireEvent.click(await screen.findByRole('button', { name: 'Next commits' }));
  const older = await screen.findByTitle('Earlier');
  expect(document.activeElement).toBe(older);
  expect(older).toBe(screen.getByRole('button', { name: `Earlier ${to.slice(0, 7)}` }));
  expect(inspect).toHaveBeenLastCalledWith({ op: 'unique', mode: 'commits', from, ref: to, offset: 100, side: 'right' }, expect.any(AbortSignal));
  await fireEvent.click(screen.getByRole('button', { name: /first\.txt/ }));
  await fireEvent.keyDown(screen.getByRole('button', { name: /first\.txt/ }), { key: 'F8' });
  const next = await screen.findByRole('button', { name: /third\.txt/ });
  expect(document.activeElement).toBe(next);
  await fireEvent.keyDown(next, { key: 'F8', shiftKey: true });
  const previous = await screen.findByRole('button', { name: /first\.txt/ });
  expect(document.activeElement).toBe(previous);
});
