import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore as store } from '../../stores/checkout.svelte';
import { BranchworkClient } from '../../api/client';
import type { RepoStatus } from '../../types/git';

const status: RepoStatus = {
  head: 'original', currentRef: 'refs/heads/main', branch: 'main', root: '/repo',
  repo: 'demo', changedCount: 1, stagedCount: 0, tree: 'index', trackedChanges: true,
  unstaged: ['one.txt'], staged: [],
};
const api = BranchworkClient.prototype;
async function preview() {
  vi.spyOn(api, 'getStatus').mockResolvedValue(status);
  vi.spyOn(api, 'getBranches').mockResolvedValue(['main']);
  vi.spyOn(api, 'getActionState').mockResolvedValue({});
  vi.spyOn(api, 'networkProgress').mockResolvedValue(null);
  const snapshot = vi.spyOn(api, 'getWorktreeSnapshot').mockResolvedValue({ text: 'shown', token: 'shown' });
  store.configure('freshness');
  await store.refresh();
  await store.selectFile('one.txt');
  return snapshot;
}

afterEach(() => {
  store.dispose();
  vi.restoreAllMocks();
});

it('reloads external edits even when the file list, index and branch are unchanged', async () => {
  const snapshot = await preview();
  snapshot.mockResolvedValue({ text: 'edited elsewhere', token: 'new' });
  await store.checkLocalChanges();
  expect(store.activePatch).toBe('edited elsewhere');
  snapshot.mockResolvedValue({ text: 'saved again', token: 'newer' });
  await store.refresh();
  expect(store.activePatchToken).toBe('newer');
});

it.each(['file', 'batch'])('keeps the displayed patch as the write condition for %s staging', async kind => {
  const snapshot = await preview();
  snapshot.mockResolvedValue({ text: 'outside edit', token: 'new' });
  const stage = vi.spyOn(api, 'stageFile').mockRejectedValue(new Error('Patch changed'));
  const batch = vi.spyOn(api, 'stageBatch').mockRejectedValue(new Error('Patch changed'));
  await expect(kind === 'file' ? store.stage('one.txt') : store.stageBatch(['one.txt', 'two.txt'], false)).rejects.toThrow('Patch changed');
  if (kind === 'file') expect(stage.mock.calls[0][2]).toBe('shown');
  else expect(batch.mock.calls[0][3]).toEqual({ file: 'one.txt', snapshot: 'shown' });
  expect(store.activePatchToken).toBe('new');
  expect(store.canUndoStaging).toBe(false);
});

it('prevents an older background patch read from replacing a newly selected file', async () => {
  const snapshot = await preview();
  let resolve!: (value: { text: string; token: string }) => void;
  snapshot.mockImplementationOnce(() => new Promise(done => resolve = done));
  const pending = store.checkLocalChanges();
  await vi.waitFor(() => expect(resolve).toBeDefined());
  snapshot.mockResolvedValue({ text: 'second', token: 'second' });
  await store.selectFile('two.txt');
  resolve({ text: 'obsolete', token: 'obsolete' });
  await pending;
  expect(store.activePatch).toBe('second');
});
