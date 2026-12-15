import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import BatchSeriesModal from './BatchSeriesModal.svelte';
import CreateBranchModal from './CreateBranchModal.svelte';
import BackupsPanel from '../views/checkout/BackupsPanel.svelte';
import GitOperationModal from './GitOperationModal.svelte';
import NetworkActionModal from './NetworkActionModal.svelte';
import { preferences } from '../stores/preferences.svelte';
import { router } from '../stores/router.svelte';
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
    if (searchParams.get('mode') === 'relationship') {
      expect(searchParams.get('mergeRef')).toBe(currentRef);
      return Promise.resolve(jsonResponse({ relationship: 'fast-forward', mergeMode: '--no-ff' }));
    }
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
  await screen.findByText('Creates a merge commit as configured in Git');
  expect(await screen.findByRole('button', { name: /Receive topic change/ })).toBeTruthy();
  completeFirstReview(jsonResponse({ oid: commit, message: 'Older response' }));
  await waitFor(() => expect(merge.disabled).toBe(false));
  expectSingleEmphasis();
  expect(screen.queryByText(/Older response/)).toBeNull();
  expect(fetcher.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);

  await fireEvent.click(merge);
  const [url] = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  const params = new URL(url, window.location.href).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ op: 'merge', ref: remoteRef, oid: upstreamOid, head, currentRef, mergeMode: '--no-ff' });
});

it('overrides fast-forward for this merge and opens recovery to review the staged result', async () => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return jsonResponse({ ok: true });
    const request = requestUrl(url);
    const op = request.searchParams.get('op');
    if (op === 'state') return jsonResponse({ head, currentRef });
    if (op === 'resolve') return jsonResponse({ oid: commit, message: 'Local tip' });
    return reviewDetails(request) ?? jsonResponse({ relationship: 'fast-forward', mergeMode: '--ff-only' });
  });
  vi.stubGlobal('fetch', fetcher);
  const navigate = vi.spyOn(router, 'checkout').mockImplementation(() => {});
  try {
    render(GitOperationModal, { props: { open: true, operation: 'merge', target: localRef, title: 'Merge' } });
    await screen.findByText('Fast-forwards main');
    const policy = screen.getByLabelText('Fast-forward policy');
    const pause = screen.getByLabelText('Stop before committing');
    expect(pause).toHaveProperty('disabled', true);
    await fireEvent.change(policy, { target: { value: '--no-ff' } });
    await fireEvent.click(pause);
    expect(screen.getByText('Stages the merge for review before committing')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Merge without committing' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('linked', 'recovery'));
    expect(Object.fromEntries(requestUrl(posted(fetcher.mock.calls)[0][0]).searchParams)).toMatchObject({
      ref: localRef, oid: commit, mergeMode: '--ff-only', mergeStrategy: '--no-ff', mergeCommit: 'pause'
    });
  } finally { navigate.mockRestore(); }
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

it.each([
  [{ relationship: 'fast-forward', mergeBlock: 'Cannot preview --squash.' }, /Cannot preview --squash/],
  [{ relationship: 'diverged', mergeMode: '--ff-only' }, /Git requires a fast-forward/]
] as const)('blocks a merge that cannot match its review (%j)', async (policy, message) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const op = requestUrl(url).searchParams.get('op');
    if (op === 'state') return jsonResponse({ head, currentRef });
    if (op === 'resolve') return jsonResponse({ oid: commit, message: 'Local tip' });
    return jsonResponse(policy);
  }));
  render(GitOperationModal, { props: { open: true, operation: 'merge', target: localRef, title: 'Merge' } });
  await screen.findByText(message);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(true);
  const retry = screen.getByRole('button', { name: 'Review again' });
  expect(retry.textContent?.trim()).toBe('Review again');
  expect(retry.classList.contains('primary')).toBe(true);
  expectSingleEmphasis();
  expect(screen.queryByRole('button', { name: /Incoming commits/ })).toBeNull();
  let finishRefresh!: () => void;
  vi.mocked(checkoutStore.refresh).mockImplementationOnce(() => new Promise<void>(resolve => { finishRefresh = resolve; }));
  await fireEvent.click(retry);
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  cancel.focus();
  finishRefresh();
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Review again' }).disabled).toBe(false));
  expect(document.activeElement).toBe(cancel);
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

it('runs a safe toolbar Pull without opening its review dialog', async () => {
  const fetcher = networkFetch(() => networkReview(0, 2));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'pull', quick: true, onsettings: vi.fn() });
  await waitFor(() => expect(posted(fetcher.mock.calls)).toHaveLength(1));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(requestUrl(posted(fetcher.mock.calls)[0][0]).searchParams.get('op')).toBe('update');
});

it('runs a safe toolbar Push without opening its review dialog', async () => {
  const fetcher = networkFetch(() => networkReview(2, 0));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', quick: true, onsettings: vi.fn() });
  await waitFor(() => expect(posted(fetcher.mock.calls)).toHaveLength(1));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(requestUrl(posted(fetcher.mock.calls)[0][0]).searchParams.get('op')).toBe('push');
});

it('keeps the Pull strategy review when the branches have diverged', async () => {
  const fetcher = networkFetch(() => networkReview(1, 2));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'pull', quick: true, onsettings: vi.fn() });
  const strategy = await screen.findByLabelText<HTMLSelectElement>('Integration strategy');
  expect(strategy.value).toBe('');
  expect(screen.getByRole('dialog', { name: 'Pull into main' })).toBeTruthy();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('keeps Push review when the destination already has incoming commits', async () => {
  const fetcher = networkFetch(() => networkReview(2, 1));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', quick: true, onsettings: vi.fn() });
  await screen.findByText(/upstream\/stable has 1 new commit/);
  expect(screen.getByRole('dialog', { name: 'Push main' })).toBeTruthy();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('shows a direct Push failure and recovery without hiding the Git error', async () => {
  const fetcher = vi.fn((url: string, init?: RequestInit) => Promise.resolve(
    init?.method === 'POST' ? new Response('Credential helper required', { status: 400 })
      : reviewDetails(requestUrl(url)) ?? jsonResponse(networkReview(1, 0))
  ));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', quick: true, onsettings: vi.fn() });
  await screen.findByText('Credential helper required');
  expect(screen.getByRole('dialog', { name: 'Push main' })).toBeTruthy();
  expect(posted(fetcher.mock.calls)).toHaveLength(1);
});

it('distinguishes a configured merge commit from an explicit fast-forward only pull', async () => {
  const fetcher = networkFetch(() => ({ ...networkReview(0, 1), mergeMode: '--no-ff' }));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'pull', onsettings: vi.fn() });
  const strategy = await screen.findByLabelText<HTMLSelectElement>('Integration strategy');
  await screen.findByText(/Fast-forwards to/);
  await fireEvent.change(strategy, { target: { value: 'pull-merge' } });
  await screen.findByText(/Creates a merge commit on main/);
  await fireEvent.click(screen.getByRole('button', { name: 'Pull' }));
  expect(requestUrl(posted(fetcher.mock.calls)[0][0]).searchParams.get('mergeMode')).toBe('--no-ff');
});

it('leaves rebase available if Git only permits fast-forward merges', async () => {
  const fetcher = networkFetch(() => ({ ...networkReview(1, 1), mergeMode: '--ff-only' }));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'pull', onsettings: vi.fn() });
  const strategy = await screen.findByLabelText<HTMLSelectElement>('Integration strategy');
  const pull = screen.getByRole<HTMLButtonElement>('button', { name: 'Pull' });
  for (const value of ['update', 'pull-merge']) {
    await fireEvent.change(strategy, { target: { value } });
    await screen.findByText(/These branches have diverged/);
    expect(pull.disabled).toBe(true);
  }
  await fireEvent.change(strategy, { target: { value: 'pull-rebase' } });
  expect(pull.disabled).toBe(false);
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('explains that Pull only checks for new commits when already ahead', async () => {
  vi.stubGlobal('fetch', networkFetch(() => networkReview(1, 0)));
  render(NetworkActionModal, { open: true, initialAction: 'pull', onsettings: vi.fn() });
  await screen.findByText(/No incoming commits. Checks/);
  expect(screen.queryByText(/Fast-forwards to/)).toBeNull();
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

it('does not automatically Pull again after the upstream moves during its one-click attempt', async () => {
  let fetched = false;
  const newTip = '4'.repeat(40);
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
  render(NetworkActionModal, { open: true, initialAction: 'pull', quick: true, onsettings: vi.fn() });
  await screen.findByText('The upstream changed. Review the fetched commits before pulling again.');
  expect(posted(fetcher.mock.calls)).toHaveLength(1);
  const pull = screen.getByRole<HTMLButtonElement>('button', { name: 'Pull' });
  expect(pull.disabled).toBe(false);
  await fireEvent.click(pull);
  await waitFor(() => expect(posted(fetcher.mock.calls)).toHaveLength(2));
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

it.each([
  [409, 'Fetch & review changes'],
  [412, 'Review again']
] as const)('retires a stale Push review and focuses the safe next step on %i', async (status, next) => {
  const fetcher = vi.fn((url: string, init?: RequestInit) => Promise.resolve(
    init?.method === 'POST'
      ? requestUrl(url).searchParams.get('op') === 'push' ? new Response('Review changed', { status }) : jsonResponse({ ok: true })
      : reviewDetails(requestUrl(url)) ?? jsonResponse(networkReview(2, 0))
  ));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', onsettings: vi.fn(), onpull: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Push all 2 commits' }));
  await screen.findByText('Review changed');
  const recover = screen.getByRole('button', { name: next });
  await waitFor(() => expect(document.activeElement).toBe(recover));
  expectSingleEmphasis();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(true);
  expect(screen.queryByRole('region', { name: 'Revision review' })).toBeNull();
  expect(posted(fetcher.mock.calls)).toHaveLength(1);
  await fireEvent.click(recover);
  await screen.findByRole('button', { name: 'Push all 2 commits' });
  expect(posted(fetcher.mock.calls).map(([url]) => requestUrl(url).searchParams.get('op')))
    .toEqual(status === 409 ? ['push', 'fetch'] : ['push']);
});

it('keeps retry available after a temporary Push failure', async () => {
  const fetcher = vi.fn((url: string, init?: RequestInit) => Promise.resolve(
    init?.method === 'POST' ? new Response('Connection interrupted', { status: 400 })
      : reviewDetails(requestUrl(url)) ?? jsonResponse(networkReview(1, 0))
  ));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction: 'push', onsettings: vi.fn() });
  await screen.findByTitle('ssh://git.example/project');
  const push = screen.getByRole<HTMLButtonElement>('button', { name: 'Push' });
  await fireEvent.click(push);
  await screen.findByText('Connection interrupted');
  await waitFor(() => expect(push.disabled).toBe(false));
  expectSingleEmphasis();
  expect(posted(fetcher.mock.calls)).toHaveLength(1);
});

it('keeps a non-current Push on the selected branch through Fetch and review', async () => {
  let reads = 0;
  const fetcher = networkFetch(() => ({
    ...networkReview(2, reads++ === 0 ? 1 : 0), kind: 'local', current: false, oid: commit
  }));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, {
    open: true, initialAction: 'push', pushTarget: { ref: localRef, oid: commit }, quick: true, onsettings: vi.fn(), onpull: vi.fn()
  });
  await screen.findByText(/Switch to one/);
  expect(screen.getByRole('dialog', { name: 'Push one' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Review pull…' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(true);
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
  await fireEvent.click(screen.getByRole('button', { name: 'Fetch & review changes' }));
  await fireEvent.click(await screen.findByRole('button', { name: 'Push all 2 commits' }));
  const requests = fetcher.mock.calls.map(([url]) => requestUrl(url)).filter(url => url.pathname.endsWith('/network'));
  expect(requests.map(url => url.searchParams.get('ref'))).toEqual([localRef, localRef, localRef, localRef]);
  const writes = posted(fetcher.mock.calls).map(([url]) => Object.fromEntries(requestUrl(url).searchParams));
  expect(writes.map(write => write.op)).toEqual(['fetch', 'push']);
  expect(writes[1]).toMatchObject({
    ref: localRef, head: `${currentRef}@${head}`, oid: commit, ticket: 'review-ticket', expectedUpstream: upstreamOid
  });
});

it.each([
  [{ oid: upstreamOid }, 'The selected branch changed'],
  [{ head: `${currentRef}@${commit}` }, 'The checked-out branch changed']
] as const)('blocks a targeted Push when the review is stale (%o)', async (changed, message) => {
  const fetcher = networkFetch(() => ({
    ...networkReview(1, 0), kind: 'local', current: false, oid: commit, ...changed
  }));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, {
    open: true, initialAction: 'push', pushTarget: { ref: localRef, oid: commit }, onsettings: vi.fn()
  });
  await screen.findByText(new RegExp(message));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Fetch & review changes' })).toBeNull();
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

it('blocks a known non-fast-forward Push in Sync while keeping Fetch and explicit force-push available', async () => {
  const fetcher = networkFetch(() => networkReview(1, 2));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, onsettings: vi.fn(), onpull: vi.fn() });
  const action = await screen.findByLabelText<HTMLSelectElement>('Remote action');
  expect(action.value).toBe('fetch');
  await fireEvent.change(action, { target: { value: 'push' } });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Review pull…' })).toBeTruthy();
  expectSingleEmphasis();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
  await fireEvent.click(screen.getByRole('button', { name: 'Fetch & review changes' }));
  const refreshed = await screen.findByLabelText<HTMLSelectElement>('Remote action');
  expect(refreshed.value).toBe('push');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review pull…' })));
  await fireEvent.change(refreshed, { target: { value: 'push-lease' } });

  expect(screen.getByText(/Replace the remote branch at/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Force push with lease' }).disabled).toBe(false);
  expectSingleEmphasis();
  await fireEvent.click(screen.getByRole('button', { name: 'Review again' }));
  await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>('Remote action').value).toBe('fetch'));
  expect(posted(fetcher.mock.calls).map(([url]) => requestUrl(url).searchParams.get('op'))).toEqual(['fetch']);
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
  await fireEvent.click(await screen.findByRole('button', { name: /Receive topic change/ }));
  await fireEvent.click(screen.getByRole('button', { name: /Outgoing commits/ }));
  expect((await screen.findByTitle('Send local change')).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(true);
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('creates a branch at the selected history commit', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', fetcher);
  render(CreateBranchModal, { open: true, at: commit });
  await fireEvent.input(screen.getByLabelText('Branch name'), { target: { value: 'from-history' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Create branch' }));

  expect(fetcher).toHaveBeenCalledWith(`/r/linked/api/branch?at=${commit}&switch=1&head=${head}&currentRef=refs%2Fheads%2Fmain`,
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

  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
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

it.each(['push', undefined] as const)('keeps the complete push scope while inspecting one commit (initial action %s)', async initialAction => {
  const fetcher = networkFetch(() => networkReview(3, 0));
  vi.stubGlobal('fetch', fetcher);
  render(NetworkActionModal, { open: true, initialAction, onsettings: vi.fn() });
  if (!initialAction) await fireEvent.change(await screen.findByLabelText('Remote action'), { target: { value: 'push' } });
  const confirm = await screen.findByRole('button', { name: 'Push all 3 commits' });
  await fireEvent.click(await screen.findByRole('button', { name: /Send local change/ }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'Diff content' }).textContent).toContain('Commit patch'));
  expect(screen.getByText(/main → upstream\/stable/).closest('header')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Push all 3 commits' })).toBe(confirm);
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});

it('keeps a visible review row in a shrinking list without stealing focus or undoing a deliberate scroll', async () => {
  const callbacks = new Map<Element, () => void>();
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe(element: Element) { callbacks.set(element, this.callback); }
    disconnect() {}
  });
  vi.stubGlobal('fetch', networkFetch(() => networkReview(3, 0)));
  render(NetworkActionModal, { open: true, initialAction: 'push', onsettings: vi.fn() });
  const row = await screen.findByRole('button', { name: /Send local change/ });
  await fireEvent.click(row);
  const target = screen.getByRole('button', { name: 'Cancel' });
  target.focus();
  const list = row.parentElement!;
  const resize = callbacks.get(list)!;
  const height = vi.spyOn(list, 'clientHeight', 'get').mockReturnValue(140);
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 20, 200, 140));
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 76, 200, 28));
  resize();
  height.mockReturnValue(64);
  resize();
  expect(list.scrollTop).toBe(20);
  expect(document.activeElement).toBe(target);
  list.scrollTop = 0;
  height.mockReturnValue(48);
  resize();
  expect(list.scrollTop).toBe(0);
});

it.each(['', 'South in progress'])('opens staged review after Undo and respects draft "%s"', async draft => {
  preferences.setDraft('linked', draft);
  const navigate = vi.spyOn(router, 'checkout').mockImplementation(() => {});
  const review = vi.fn();
  window.addEventListener('branchwork:review-staged', review, { once: true });
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return jsonResponse({ ok: true });
    return jsonResponse(requestUrl(url).searchParams.get('op') === 'state'
      ? { head, currentRef } : { oid: head, message: 'North\n\nDetails' });
  });
  vi.stubGlobal('fetch', fetcher);
  render(GitOperationModal, { props: { open: true, operation: 'undo', target: head, title: 'Undo' } });
  await fireEvent.click(await screen.findByRole('checkbox', { name: /Keep changes staged/ }));
  expect(preferences.drafts.linked).toBe(draft);
  await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(review).toHaveBeenCalledOnce());
  const write = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(requestUrl(write[0]).searchParams.get('keepStaged')).toBe('1');
  expect(navigate).toHaveBeenCalledWith('linked', 'changes');
  expect(preferences.drafts.linked).toBe(draft || 'North\n\nDetails');
  preferences.setDraft('linked', '');
});

it.each(['rebase', 'revert', 'cherry-pick'])('explains why %s is blocked before confirmation with tracked edits', async operation => {
  const status = checkoutStore.status!;
  checkoutStore.status = { ...status, trackedChanges: true };
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) => {
    const url = requestUrl(path);
    return reviewDetails(url) ?? jsonResponse({ head, currentRef, oid: commit, message: 'Tip', relationship: 'diverged' });
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    render(GitOperationModal, { props: { open: true, operation, target: localRef, title: 'Apply operation' } });
    expect(await screen.findByText(/Commit or stash local changes/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply operation' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Review Local Changes' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Revision review' })).toBeNull();
    expect(posted(fetcher.mock.calls)).toHaveLength(0);
  } finally {
    checkoutStore.status = status;
  }
});

it.each(['cherry-pick', 'revert'])('reviews the selected mainline patch before %s, and invalidates a rejected target', async operation => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    const url = requestUrl(path);
    if (init?.method === 'POST') return new Response('Revision moved. Review again.', { status: 400 });
    if (url.searchParams.get('mode') === 'parents') return jsonResponse({ parents: [head, upstreamOid], subjects: {} });
    if (url.pathname.endsWith('/diff')) {
      const parent = url.searchParams.get('parent');
      return new Response('@@ -1 +1 @@\n-start\n+From ' + parent + '\n');
    }
    return reviewDetails(url) ?? jsonResponse({ head, currentRef, oid: commit, message: 'Merge topic' });
  });
  vi.stubGlobal('fetch', fetcher);
  render(GitOperationModal, { props: { open: true, operation, target: localRef, title: 'Apply operation' } });
  const content = () => screen.getByRole('region', { name: 'Diff content' }).textContent;
  await waitFor(() => expect(content()).toContain('From ' + head));
  await fireEvent.change(screen.getByRole('combobox', { name: 'Mainline parent' }), { target: { value: '2' } });
  await waitFor(() => expect(content()).toContain('From ' + upstreamOid));
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
  const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Apply operation' });
  // jsdom doesn't drop focus when the submitted button becomes disabled.
  apply.focus();
  apply.blur();
  await fireEvent.click(apply);
  expect(await screen.findByText(/Revision moved/)).toBeTruthy();
  const request = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(Object.fromEntries(requestUrl(request[0]).searchParams)).toMatchObject({ mainline: '2', op: operation, ref: localRef, oid: commit, head, currentRef });
  expect(apply.disabled).toBe(true);
  expect(screen.queryByRole('region', { name: 'Diff content' })).toBeNull();
  const retry = screen.getByRole('button', { name: 'Review again' });
  expect(retry.textContent?.trim()).toBe('Review again');
  expect(retry.classList.contains('primary')).toBe(true);
  expectSingleEmphasis();
  await waitFor(() => expect(document.activeElement).toBe(retry));
  await fireEvent.click(retry);
  await waitFor(() => expect(apply.disabled).toBe(false));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  expect(posted(fetcher.mock.calls)).toHaveLength(1);
});

it('starts a diverged rebase on the local side and keeps the reviewed target when changing direction', async () => {
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) => {
    const url = requestUrl(path);
    return reviewDetails(url) ?? jsonResponse({ head, currentRef, oid: commit, message: 'Topic tip', relationship: 'diverged' });
  });
  vi.stubGlobal('fetch', fetcher);
  render(GitOperationModal, { props: { open: true, operation: 'rebase', target: localRef, title: 'Rebase' } });
  expect(await screen.findByText('Replays main onto one')).toBeTruthy();
  await fireEvent.click(await screen.findByText('Send local change'));
  await fireEvent.click(screen.getByRole('button', { name: /Incoming commits/ }));
  await screen.findByText('Receive topic change');
  expect(screen.getByText('Replays main onto one')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: /Local commits/ }));
  expect((await screen.findByTitle('Send local change')).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Replays main onto one')).toBeTruthy();
  expect(posted(fetcher.mock.calls)).toHaveLength(0);
});
