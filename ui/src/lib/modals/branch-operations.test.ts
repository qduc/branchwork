import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import BatchSeriesModal from './BatchSeriesModal.svelte';
import CreateBranchModal from './CreateBranchModal.svelte';
import BackupsPanel from '../views/checkout/BackupsPanel.svelte';
import GitOperationModal from './GitOperationModal.svelte';
import NetworkActionModal from './NetworkActionModal.svelte';
import { checkoutStore } from '../stores/checkout.svelte';

const commit = '1'.repeat(40);
const head = '2'.repeat(40);
const currentRef = 'refs/heads/main';
const localRef = 'refs/heads/one';
const remoteRef = 'refs/remotes/origin/two';
const upstreamOid = '3'.repeat(40);

vi.mock('../stores/checkout.svelte', () => ({
  checkoutStore: {
    id: 'linked',
    status: { repo: 'Demo', head: '2'.repeat(40), branch: 'main', currentRef: 'refs/heads/main' },
    action: { branches: [
      { ref: 'refs/heads/main', branch: 'main', kind: 'local' },
      { ref: 'refs/heads/one', branch: 'one', kind: 'local' },
      { ref: 'refs/remotes/origin/two', branch: 'origin/two', kind: 'remote' }
    ] },
    activeCommit: { id: '1'.repeat(40) },
    localBranches: ['main', 'one', 'two'],
    refresh: vi.fn(),
    refreshAfterOperation: vi.fn(),
    trackNetworkProgress: vi.fn((_checkout, request) => request),
    loadHistory: vi.fn()
  }
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const jsonResponse = (data: unknown) => new Response(JSON.stringify(data));
const requestUrl = (url: string) => new URL(url, window.location.href);

function reviewDetails(url: URL) {
  const mode = url.searchParams.get('mode');
  const op = url.searchParams.get('op');
  const incoming = url.searchParams.get('side') === 'right';
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to') ?? url.searchParams.get('ref');
  const files = [{ path: 'file.txt', status: 'M' }];
  if (mode === 'stats') return jsonResponse({ added: 7, removed: 3 });
  if (mode === 'commits') return jsonResponse({
    from, to, rows: [{ id: commit, side: incoming ? 'right' : 'left', subject: incoming ? 'Receive topic change' : 'Send local change' }], nextOffset: null
  });
  if (op === 'unique' && mode === 'summary') return jsonResponse({ from, to, leftCount: 0, rightCount: 1 });
  if (mode === 'files' || url.pathname.endsWith('/files') && mode !== 'parents') {
    return jsonResponse({ from, to, base: from, files, total: 1, page: 0, pages: 1 });
  }
  if (mode === 'parents') return jsonResponse({ parents: [head], subjects: {} });
  if (url.pathname.endsWith('/diff')) return new Response('diff --git a/file.txt b/file.txt\n@@ -1 +1 @@\n-before\n+Commit patch\n');
  if (mode === 'file') return jsonResponse({
    text: 'diff --git a/file.txt b/file.txt\n@@ -1 +1 @@\n-before\n+Range patch\n', next: null
  });
}

it('starts Merge with a branch picker and only applies the branch explicitly reviewed', async () => {
  let completeFirstReview!: (result: Response) => void;
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    const { searchParams } = new URL(url, window.location.href);
    const op = searchParams.get('op');
    if (op === 'state') return Promise.resolve(jsonResponse({ head, currentRef }));
    if (op === 'resolve' && searchParams.get('ref') === localRef) {
      return new Promise<Response>(resolve => { completeFirstReview = resolve; });
    }
    if (op === 'resolve') return Promise.resolve(jsonResponse({ oid: upstreamOid, message: 'Remote tip' }));
    if (searchParams.get('mode') === 'relationship') return Promise.resolve(jsonResponse({ relationship: 'fast-forward' }));
    if (init?.method === 'POST') return Promise.resolve(jsonResponse({ ok: true }));
    return Promise.resolve(reviewDetails(requestUrl(url)) ?? new Response('Unexpected request', { status: 500 }));
  });
  vi.stubGlobal('fetch', fetcher);
  render(GitOperationModal, { open: true, operation: 'merge', title: 'Merge' });
  const select = screen.getByLabelText('Incoming branch') as HTMLSelectElement;
  const merge = screen.getByRole<HTMLButtonElement>('button', { name: 'Merge' });
  expect(select.value).toBe('');
  expect(screen.queryByRole('option', { name: 'main' })).toBeNull();
  expect(merge.disabled).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();

  await fireEvent.change(select, { target: { value: localRef } });
  expect(merge.disabled).toBe(true);
  await fireEvent.change(select, { target: { value: remoteRef } });
  await screen.findByText(/Remote tip/);
  expect(await screen.findByRole('button', { name: /Receive topic change/ })).toBeTruthy();
  completeFirstReview(jsonResponse({ oid: commit, message: 'Older response' }));
  await waitFor(() => expect(merge.disabled).toBe(false));
  expectSingleEmphasis();
  expect(screen.queryByText(/Older response/)).toBeNull();
  expect(fetcher.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);

  await fireEvent.click(merge);
  const [url] = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  const params = new URL(url, window.location.href).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ op: 'merge', ref: remoteRef, oid: upstreamOid, head, currentRef });
});

it('opens Merge review directly for the branch supplied by a context action', async () => {
  const fetcher = vi.fn((url: string) => {
    const { searchParams } = new URL(url, window.location.href);
    switch (searchParams.get('op')) {
      case 'state': return Promise.resolve(jsonResponse({ head, currentRef }));
      case 'resolve':
        expect(searchParams.get('ref')).toBe(localRef);
        return Promise.resolve(jsonResponse({ oid: commit, message: 'Local tip' }));
      default: return Promise.resolve(reviewDetails(requestUrl(url)) ?? jsonResponse({ relationship: 'already-merged' }));
    }
  });
  vi.stubGlobal('fetch', fetcher);
  render(GitOperationModal, { props: { open: true, operation: 'merge', target: localRef, title: 'Merge' } });

  await screen.findByText('Already merged');
  expect(screen.queryByLabelText('Incoming branch')).toBeNull();
  expect(screen.queryByRole('button', { name: /Incoming commits/ }), 'Nothing to review once already merged').toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(true);
  expect(fetcher.mock.calls.some(([url]) => requestUrl(url).searchParams.get('mode') === 'relationship')).toBe(true);
});

function networkReview(ahead: number, behind: number) {
  return {
    current: true, fetch: true, update: true, 'pull-merge': true, 'pull-rebase': true, push: true, 'push-lease': true,
    head: `${currentRef}@${head}`, oid: head, upstreamOid, remote: 'upstream', branch: 'stable', ticket: 'review-ticket',
    fetchUrl: 'https://git.example/project', pushUrl: 'ssh://git.example/project',
    counts: { ahead, behind },
  };
}

function networkFetch(lookup: () => ReturnType<typeof networkReview>) {
  return vi.fn((url: string, init?: RequestInit) => Promise.resolve(
    init?.method === 'POST' ? jsonResponse({ ok: true })
      : reviewDetails(requestUrl(url)) ?? jsonResponse(lookup())
  ));
}

const posted = (calls: Array<[string, RequestInit?]>) => calls.filter(([, init]) => init?.method === 'POST');

// docs/dialog-design.md principle 4: a footer never offers two emphasized actions at once.
function expectSingleEmphasis() {
  const emphasized = [...document.querySelectorAll<HTMLButtonElement>('.modal footer .button')]
    .filter(button => !button.disabled && (button.classList.contains('primary') || button.classList.contains('danger')));
  expect(emphasized.map(button => button.textContent?.trim())).toHaveLength(1);
}

it('preselects fast-forward only for Pull and requires separate confirmation', async () => {
  const fetcher = networkFetch(() => networkReview(0, 2));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'pull', onsettings: vi.fn() });
  const strategy = await screen.findByLabelText<HTMLSelectElement>('Integration strategy');
  expect(strategy.value).toBe('update');
  expect(screen.getByText('upstream/stable')).toBeTruthy();
  expect(screen.getByTitle('https://git.example/project')).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'Force push with lease' })).toBeNull();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
  const fetched = vi.fn();
  window.addEventListener('branchwork:fetched', fetched, { once: true });
  try {
    await fireEvent.click(screen.getByRole('button', { name: 'Pull' }));
    await waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    expect(fetched.mock.calls[0][0].detail).toEqual({ checkout: 'linked', ref: currentRef });
  } finally {
    window.removeEventListener('branchwork:fetched', fetched);
  }

  const [url, init] = posted(fetcher.mock.calls)[0];
  expect(init?.method).toBe('POST');
  expect(Object.fromEntries(new URL(url, window.location.href).searchParams)).toMatchObject({
    op: 'update', ref: currentRef, head: `${currentRef}@${head}`, oid: head, ticket: 'review-ticket', reviewedUpstream: upstreamOid
  });
});

it('keeps Pull open and requires a second confirmation when fetch reveals a moving upstream', async () => {
  const newTip = '4'.repeat(40);
  let fetched = false;
  const fetcher = vi.fn((path: string, init?: RequestInit) => {
    const url = requestUrl(path);
    if (init?.method === 'POST') {
      if (fetched) return Promise.resolve(jsonResponse({ ok: true }));
      fetched = true;
      return Promise.resolve(jsonResponse({ ok: false, reviewedUpstreamChanged: true }));
    }
    return Promise.resolve(reviewDetails(url) ?? jsonResponse({
      ...networkReview(0, fetched ? 2 : 1), upstreamOid: fetched ? newTip : ''
    }));
  });
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'pull', onsettings: vi.fn() });
  await screen.findByLabelText('Integration strategy');
  const pull = screen.getByRole('button', { name: 'Pull' });
  await fireEvent.click(pull);
  expect(await screen.findByText('The upstream changed. Review the fetched commits before pulling again.')).toBeTruthy();
  expect(await screen.findByText(newTip.slice(0, 12))).toBeTruthy();
  expect(posted(fetcher.mock.calls)).toHaveLength(1);
  expect(requestUrl(posted(fetcher.mock.calls)[0][0]).searchParams.get('reviewedUpstream')).toBe('missing');
  await fireEvent.click(pull);
  expect(requestUrl(posted(fetcher.mock.calls)[1][0]).searchParams.get('reviewedUpstream')).toBe(newTip);
});

it('requires an explicit integration strategy for a diverged Pull', async () => {
  const fetcher = networkFetch(() => networkReview(1, 2));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'pull', onsettings: vi.fn() });
  const strategy = await screen.findByLabelText<HTMLSelectElement>('Integration strategy');
  const pull = screen.getByRole<HTMLButtonElement>('button', { name: 'Pull' });
  expect(strategy.value).toBe('');
  expect(pull.disabled).toBe(true);
  await fireEvent.change(strategy, { target: { value: 'pull-merge' } });
  expect(pull.disabled).toBe(false);
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('offers fetch and pull recovery when Push is behind', async () => {
  let reads = 0;
  const fetcher = networkFetch(() => networkReview(1, reads++ === 0 ? 2 : 0));
  const onpull = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', onsettings: vi.fn(), onpull });
  const push = screen.getByRole<HTMLButtonElement>('button', { name: 'Push' });
  const fetchAgain = await screen.findByRole('button', { name: 'Fetch & review changes' });
  expect(push.disabled).toBe(true);
  expectSingleEmphasis();
  expect(screen.getByRole('button', { name: 'Review pull…' }).classList.contains('primary')).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: 'Review pull…' }));
  expect(onpull).toHaveBeenCalledOnce();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);

  await fireEvent.click(fetchAgain);
  await waitFor(() => expect(push.disabled).toBe(false));
  expectSingleEmphasis();
  expect(requestUrl(posted(fetcher.mock.calls)[0][0]).searchParams.get('op')).toBe('fetch');
  await fireEvent.click(push);
  expect(requestUrl(posted(fetcher.mock.calls)[1][0]).searchParams.get('op')).toBe('push');
});

it('keeps Fetch and explicitly selected force-push available through Sync', async () => {
  const fetcher = networkFetch(() => networkReview(1, 2));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, onsettings: vi.fn() });
  const action = await screen.findByLabelText<HTMLSelectElement>('Remote action');
  expect(action.value).toBe('fetch');
  await fireEvent.change(action, { target: { value: 'push-lease' } });

  expect(screen.getByText(/Replace the remote branch at/)).toBeTruthy();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('reviews Push direction, aggregate changes and individual commit patches without writing', async () => {
  const fetcher = networkFetch(() => networkReview(1, 1));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', onsettings: vi.fn() });
  const outgoing = await screen.findByRole('button', { name: /Send local change/ });
  expect(screen.getByTitle('ssh://git.example/project')).toBeTruthy();
  const files = screen.getByRole('region', { name: 'Changed files' });
  await within(files).findByRole('button', { name: /file\.txt/ });
  await waitFor(() => expect(screen.getByRole('region', { name: 'Diff content' }).textContent).toContain('Range patch'));
  expect(await screen.findByText('+7')).toBeTruthy();
  expect(screen.getByText('−3')).toBeTruthy();
  expect(fetcher.mock.calls.some(([url]) => {
    const params = requestUrl(url).searchParams;
    return params.get('mode') === 'files' && params.get('from') === upstreamOid && params.get('to') === head;
  })).toBe(true);
  await fireEvent.click(outgoing);
  await waitFor(() => expect(screen.getByRole('region', { name: 'Diff content' }).textContent).toContain('Commit patch'));
  expect(within(screen.getByRole('region', { name: 'File diff' })).getByText(head.slice(0, 12))).toBeTruthy();
  expect(fetcher.mock.calls.some(([url]) => requestUrl(url).searchParams.get('id') === commit)).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: /Incoming commits/ }));
  expect(await screen.findByRole('button', { name: /Receive topic change/ })).toBeTruthy();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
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
  render(BackupsPanel, { onrestore, onopencommit: vi.fn() });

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

it('explains tracked edits in merge review before submitting an otherwise eligible branch', async () => {
  const status = checkoutStore.status!;
  checkoutStore.status = { ...status, trackedChanges: true };
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    const op = new URL(url, window.location.href).searchParams.get('op');
    if (op === 'state') return Promise.resolve(jsonResponse({ head, currentRef }));
    if (op === 'resolve') return Promise.resolve(jsonResponse({ oid: commit, message: 'Local tip' }));
    return Promise.resolve(jsonResponse({ relationship: 'fast-forward' }));
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    render(GitOperationModal, { props: { open: true, target: localRef, operation: 'merge', title: 'Merge' } });
    await screen.findByText('Then: fast-forwards main.');
    expect(screen.getByText('Commit or stash local changes first.')).toBeTruthy();
    const merge = screen.getByRole<HTMLButtonElement>('button', { name: 'Merge' });
    expect(merge.disabled).toBe(true);
    // DESIGN.md §1: the blocked action stays in place; the step that unblocks it carries the emphasis.
    expect(screen.getByRole('button', { name: 'Review Local Changes' }).classList.contains('primary')).toBe(true);
    expect(screen.queryByRole('button', { name: /Incoming commits/ }), 'Review waits until the merge can run').toBeNull();
    expectSingleEmphasis();
    expect(fetcher.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  } finally {
    checkoutStore.status = status;
  }
});

it('points a Push without an upstream to Remotes as the one way forward', async () => {
  const fetcher = networkFetch(() => ({ ...networkReview(0, 0), push: false, fetch: false, remote: '', branch: '', upstreamOid: '' }));
  const onsettings = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', onsettings });
  expect(await screen.findByText('No upstream branch')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(true);
  const setUpstream = screen.getByRole('button', { name: 'Set upstream…' });
  expect(setUpstream.classList.contains('primary')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Remotes' }), 'Remotes is offered once, as the resolving action').toBeNull();
  expectSingleEmphasis();
  await fireEvent.click(setUpstream);
  expect(onsettings).toHaveBeenCalledOnce();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('names a branch beside the object that opened it, while history rewrites stay blocking', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ head, currentRef, oid: commit, message: 'Subject' })));
  const { unmount } = render(GitOperationModal, { props: { open: true, operation: 'rename', target: localRef, title: 'Rename' } });
  const rename = await screen.findByRole('dialog');
  expect(rename.getAttribute('aria-modal'), 'Renaming leaves the checkout usable').toBe('false');
  unmount();

  render(GitOperationModal, { props: { open: true, operation: 'rebase', target: localRef, title: 'Rebase' } });
  expect((await screen.findByRole('dialog')).getAttribute('aria-modal')).toBe('true');
});
