import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import BatchSeriesModal from './BatchSeriesModal.svelte';
import CreateBranchModal from './CreateBranchModal.svelte';
import HistoryBackupsModal from './HistoryBackupsModal.svelte';
import GitOperationModal from './GitOperationModal.svelte';
import { checkoutStore } from '../stores/checkout.svelte';

const commit = '1'.repeat(40);
const head = '2'.repeat(40);

vi.mock('../stores/checkout.svelte', () => ({
  checkoutStore: {
    id: 'linked',
    status: { repo: 'Demo', head: '2'.repeat(40), branch: 'main' },
    activeCommit: { id: '1'.repeat(40) },
    localBranches: ['main', 'one', 'two'],
    refresh: vi.fn(),
    refreshAfterOperation: vi.fn(),
    loadHistory: vi.fn()
  }
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('creates a branch at the selected history commit', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', fetcher);
  render(CreateBranchModal, { open: true, at: commit });
  await fireEvent.input(screen.getByLabelText('Branch name'), { target: { value: 'from-history' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Create branch' }));

  expect(fetcher).toHaveBeenCalledWith(`/r/linked/api/branch?at=${commit}&switch=1`,
    expect.objectContaining({ method: 'POST', body: 'from-history' }));
});

it('requires a new review after changing the batch destination', async () => {
  const preview = { head, currentRef: 'refs/heads/main', destinationOid: head, commits: [{ oid: commit, subject: 'Selected commit' }] };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(preview)))
    .mockResolvedValueOnce(new Response(JSON.stringify(preview)))
    .mockResolvedValueOnce(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', fetcher);
  render(BatchSeriesModal, { open: true });
  await fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'cherry-pick-to-branch' } });
  await fireEvent.change(screen.getByLabelText('Destination branch'), { target: { value: 'one' } });
  const review = screen.getByRole('button', { name: 'Review series' });
  const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Run series' });
  await fireEvent.click(review);
  await waitFor(() => expect(apply.disabled).toBe(false));

  await fireEvent.change(screen.getByLabelText('Destination branch'), { target: { value: 'two' } });
  expect(apply.disabled).toBe(true);
  await fireEvent.click(apply);
  expect(fetcher).toHaveBeenCalledTimes(1);

  await fireEvent.click(review);
  await waitFor(() => expect(apply.disabled).toBe(false));
  await fireEvent.click(apply);
  const [url, init] = fetcher.mock.calls[2];
  const params = new URL(url, window.location.href).searchParams;
  expect(params.get('destination')).toBe('refs/heads/two');
  expect(params.get('destinationOid')).toBe(head);
  expect(init).toMatchObject({ method: 'POST', body: '' });
});

it('opens a reset review before mutating a checkout from a backup', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    backups: [{ id: commit, subject: 'Previous tip' }], page: 0, pages: 1
  })));
  vi.stubGlobal('fetch', fetcher);
  const onrestore = vi.fn();
  render(HistoryBackupsModal, { open: true, onrestore, onopencommit: vi.fn() });

  await fireEvent.click(await screen.findByRole('button', { name: 'Reset to this backup…' }));

  expect(onrestore).toHaveBeenCalledWith(commit);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toContain('/api/rewrite?op=backups');
});

it('keeps the reviewed HEAD when the checkout refreshes before an action', async () => {
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    const op = new URL(url, window.location.href).searchParams.get('op');
    if (op === 'state') return Promise.resolve(new Response(JSON.stringify({ head, currentRef: 'refs/heads/main' })));
    if (op === 'resolve') return Promise.resolve(new Response(JSON.stringify({ oid: head, message: 'Original message' })));
    if (init?.method === 'POST') return Promise.resolve(new Response('{"ok":true}'));
    throw new Error(`Unexpected request for ${url}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(GitOperationModal, { props: { open: true, operation: 'undo', target: head, title: 'Undo commit' } });
  const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Undo commit' });
  await waitFor(() => expect(apply.disabled).toBe(false));

  const refreshedHead = '3'.repeat(40);
  checkoutStore.status!.head = refreshedHead;
  try {
    await fireEvent.click(apply);
    const [url, init] = fetcher.mock.calls[2];
    const params = new URL(url, window.location.href).searchParams;
    expect(params.get('head')).toBe(head);
    expect(params.get('ref')).toBe(head);
    expect(params.get('currentRef')).toBe('refs/heads/main');
    expect(init?.method).toBe('POST');
  } finally {
    checkoutStore.status!.head = head;
  }
});

it('keeps the completion refresh scoped when switching checkouts during branch creation', async () => {
  let complete!: (response: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { complete = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const refresh = vi.mocked(checkoutStore.refreshAfterOperation);
  refresh.mockClear();
  render(CreateBranchModal, { open: true, at: commit });
  await fireEvent.input(screen.getByLabelText('Branch name'), { target: { value: 'other-branch' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Create branch' }));
  expect(fetcher).toHaveBeenCalledTimes(1);

  checkoutStore.id = 'another-checkout';
  try {
    complete(new Response('{"ok":true}'));
    await waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith('linked', true));
  } finally {
    checkoutStore.id = 'linked';
  }
});
