import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import CommitDiffOverlay from '../views/diff/CommitDiffOverlay.svelte';
import LineInspectionModal from './LineInspectionModal.svelte';
import RevisionTreeModal from './RevisionTreeModal.svelte';

const revision = 'a'.repeat(40);
const parent = 'b'.repeat(40);
const checkoutId = 'linked';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps a nested tree search and its cursor pinned to the resolved revision', async () => {
  const fetcher = vi.fn(async (path: string) => {
    const params = new URL(path, window.location.origin).searchParams;
    if (params.get('op') === 'blob') return Response.json('Exact file contents');
    if (params.has('cursor')) return Response.json({
      revision, entries: [{ path: 'src/file-two.txt', kind: 'blob' }], nextCursor: null
    });
    if (params.has('q')) return Response.json({
      revision, entries: [{ path: 'src/file-one.txt', kind: 'blob' }], nextCursor: 'scope:50'
    });
    return Response.json({
      revision,
      entries: params.has('path') ? [{ path: 'src/other.txt', kind: 'blob' }] : [{ path: 'src', kind: 'tree' }],
      nextCursor: null
    });
  });
  vi.stubGlobal('fetch', fetcher);
  const oninspect = vi.fn();
  render(RevisionTreeModal, { open: true, checkoutId, initialRef: 'main', oninspect });
  await fireEvent.click(await screen.findByRole('button', { name: 'src/' }));
  await screen.findByRole('button', { name: 'src/other.txt' });
  await fireEvent.input(screen.getByLabelText('Find files and folders'), { target: { value: 'file' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('button', { name: 'src/file-one.txt' });
  await fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await fireEvent.click(await screen.findByRole('button', { name: 'src/file-two.txt' }));
  expect(await screen.findByText('Exact file contents')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Inspect lines' }));

  expect(oninspect).toHaveBeenCalledWith({ ref: revision, path: 'src/file-two.txt', start: 1, end: 1 });
  expect(fetcher.mock.calls[3][0]).toBe(`/r/linked/api/inspect?op=tree&mode=page&ref=${revision}&path=src&q=file&cursor=scope%3A50`);
  expect(fetcher.mock.calls[4][0]).toBe(`/r/linked/api/inspect?op=blob&ref=${revision}&path=src%2Ffile-two.txt`);
});

it('inspects a renamed file on the selected side of its committed diff', async () => {
  const patch = 'diff --git a/old.txt b/new.txt\n@@ -8,2 +10,2 @@\n same\n-old\n+new\n';
  const fetcher = vi.fn(async (path: string) => path.includes('/diff?')
    ? new Response(patch)
    : Response.json({ rows: [{ id: parent, line: 8, originalLine: 8, author: 'Author', subject: 'Change', text: 'same' }] }));
  vi.stubGlobal('fetch', fetcher);
  const oninspect = vi.fn();
  render(CommitDiffOverlay, { checkoutId, commitId: revision, parent, oldPath: 'old.txt', file: 'new.txt', onclose: vi.fn(), oninspect });

  const before = await screen.findAllByRole('button', { name: 'Before line 8' });
  await fireEvent.click(before[0]);
  await fireEvent.click(screen.getAllByRole('button', { name: 'Before line 9' })[0], { shiftKey: true });
  await fireEvent.click(screen.getByRole('button', { name: 'Inspect lines' }));
  const target = { ref: parent, path: 'old.txt', start: 8, end: 9 };
  expect(oninspect).toHaveBeenCalledWith(target);

  render(LineInspectionModal, { props: { open: true, checkoutId, target, oncommit: vi.fn() } });
  await fireEvent.click(screen.getByRole('button', { name: 'Show blame' }));
  expect(await screen.findByText('Line 8 · Author · Change')).toBeTruthy();
  expect(fetcher.mock.calls[1][0]).toBe(`/r/linked/api/inspect?op=blame&ref=${parent}&path=old.txt&start=8&end=9`);
});
