import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import CommitDiffOverlay from '../views/diff/CommitDiffOverlay.svelte';
import LineInspectionTab from '../views/diff/LineInspectionTab.svelte';
import RevisionTreeTab from '../views/diff/RevisionTreeTab.svelte';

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
  const onrevision = vi.fn();
  render(RevisionTreeTab, { checkoutId, initialRef: 'main', oninspect, onrevision });
  await fireEvent.click(await screen.findByRole('button', { name: 'src/' }));
  await screen.findByRole('button', { name: 'src/other.txt' });
  await fireEvent.input(screen.getByLabelText('Find files and folders'), { target: { value: 'file' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('button', { name: 'src/file-one.txt' });
  await fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  const file = await screen.findByRole('button', { name: 'src/file-two.txt' });
  const input = screen.getByLabelText('Find files and folders');
  input.focus();
  await fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(file);
  await fireEvent.keyDown(file, { key: 'ArrowRight' });
  expect(await screen.findByDisplayValue('Exact file contents')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Inspect lines' }));

  expect(oninspect).toHaveBeenCalledWith({ ref: revision, path: 'src/file-two.txt', start: 1, end: 1 });
  await fireEvent.keyDown(screen.getByDisplayValue('Exact file contents'), { key: 'Escape' });
  expect(document.activeElement).toBe(file);
  await fireEvent.input(screen.getByLabelText('Revision'), { target: { value: 'topic' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Open revision' }));
  expect(onrevision).toHaveBeenCalledWith('topic');
  expect(screen.getByText('Page 2')).toBeTruthy();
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

  render(LineInspectionTab, { props: { checkoutId, target, oncommit: vi.fn() } });
  expect(await screen.findByText('Line 8 · Author · Change')).toBeTruthy();
  await fireEvent.input(screen.getByLabelText('End line'), { target: { value: '11' } });
  expect(screen.queryByText('Line 8 · Author · Change')).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Show blame' }));
  expect(await screen.findByText('Line 8 · Author · Change')).toBeTruthy();
  expect(fetcher.mock.calls[2][0]).toContain('start=8&end=11');
  expect(fetcher.mock.calls[1][0]).toBe(`/r/linked/api/inspect?op=blame&ref=${parent}&path=old.txt&start=8&end=9`);
});

it('keeps tree keyboard navigation after unavailable and empty file previews', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const params = new URL(path, window.location.origin).searchParams;
    if (params.get('op') === 'tree') return Response.json({
      revision, entries: ['binary', 'empty'].map(path => ({ path, kind: 'blob' })), nextCursor: null
    });
    if (params.get('path') === 'binary') return new Response('Binary file.', { status: 400 });
    return Response.json('');
  }));
  render(RevisionTreeTab, { checkoutId, initialRef: revision, oninspect: vi.fn(), onrevision: vi.fn() });
  const binary = await screen.findByRole('button', { name: 'binary' });
  await fireEvent.click(binary);
  await screen.findByRole('alert');
  expect(document.activeElement).toBe(binary);
  await fireEvent.keyDown(binary, { key: 'ArrowDown' });
  const empty = screen.getByRole('button', { name: 'empty' });
  expect(document.activeElement).toBe(empty);
  empty.blur(); // Disabling the opened row removes focus in a browser.
  await fireEvent.click(empty);
  const preview = await screen.findByText('This file is empty.');
  expect(document.activeElement).toBe(preview);
  await fireEvent.keyDown(preview, { key: 'Escape' });
  expect(document.activeElement).toBe(empty);
});

it('inspects only the selected source lines and resets the range for another file', async () => {
  const contents = 'first\r\nsecond\r\nthird\r\n' + 'more\r\n'.repeat(198);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('op=blob')
    ? Response.json(contents)
    : Response.json({ revision, entries: ['one/a', 'two/a'].map(path => ({ path, kind: 'blob' })) })));
  const oninspect = vi.fn();
  render(RevisionTreeTab, { checkoutId, initialRef: 'main', oninspect, onrevision: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'one/a' }));
  const source = await screen.findByLabelText<HTMLTextAreaElement>('File contents');
  expect(source.readOnly).toBe(true);
  const inspect = screen.getByRole<HTMLButtonElement>('button', { name: 'Inspect lines' });
  async function select(start: number, end: number) {
    source.setSelectionRange(start, end, 'backward');
    await fireEvent(source, new Event('selectionchange'));
  }
  await select(7, source.value.indexOf('more'));
  expect(screen.getByText('Lines 2–3')).toBeTruthy();
  await fireEvent.click(inspect);
  expect(oninspect).toHaveBeenCalledWith({ ref: revision, path: 'one/a', start: 2, end: 3 });
  await select(0, source.value.length);
  expect(inspect.disabled).toBe(true);
  expect(screen.getByText('Choose up to 200 lines.')).toBeTruthy();
  await select(source.value.length, source.value.length);
  await fireEvent.click(inspect);
  expect(oninspect).toHaveBeenLastCalledWith({ ref: revision, path: 'one/a', start: 201, end: 201 });
  await fireEvent.keyDown(source, { key: 'Escape' });
  await fireEvent.click(screen.getByRole('button', { name: 'two/a' }));
  await fireEvent.click(await screen.findByRole('button', { name: 'Inspect lines' }));
  expect(oninspect).toHaveBeenLastCalledWith({ ref: revision, path: 'two/a', start: 1, end: 1 });
});
