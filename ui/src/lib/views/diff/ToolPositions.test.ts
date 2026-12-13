import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import RevisionReview from '../../modals/RevisionReview.svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../../stores/checkout.svelte';
import { toolTabs, type ToolTab } from '../../stores/toolTabs.svelte';
import CommitDiffOverlay from './CommitDiffOverlay.svelte';

afterEach(() => {
  cleanup();
  checkoutStore.id = '';
  vi.unstubAllGlobals();
});

function editor(checkoutId: string, tool: ToolTab) {
  checkoutStore.id = checkoutId;
  toolTabs.resume(checkoutId, tool);
  return render(CommitDiffOverlay, {
    checkoutId, get tool() { return toolTabs.active(checkoutId); },
    oninspect: vi.fn(), onclose: vi.fn(),
  });
}

const revision = 'a'.repeat(40);
const patch = { text: '@@ -1 +1 @@\n-old\n+new\n' };

it('restores a pending preview at the exact tree revision until the tab closes', async () => {
  const tree = { kind: 'tree', ref: 'main' } as const;
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finish = resolve; });
  let reads = 0;
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('op=blob')) return ++reads === 1 ? delayed : Response.json('Restored');
    const entries = url.includes('path=src') ? [{ path: 'src/a', kind: 'blob' }] : [{ path: 'src', kind: 'tree' }];
    return Response.json({ revision, entries });
  });
  vi.stubGlobal('fetch', fetcher);
  const first = editor('tree-a', tree);
  await fireEvent.click(await screen.findByText('src/'));
  await fireEvent.click(await screen.findByText('src/a'));
  first.unmount();
  const second = editor('tree-b', tree);
  await screen.findByText('src/');
  second.unmount();
  editor('tree-a', tree);
  const preview = await screen.findByDisplayValue<HTMLTextAreaElement>('Restored');
  expect(document.activeElement).toBe(preview);
  expect(fetcher.mock.calls.at(-2)?.[0]).toContain(`ref=${revision}&path=src`);
  finish(Response.json('Late preview'));
  preview.setSelectionRange(1, 4);
  await fireEvent(preview, new Event('selectionchange'));
  preview.scrollTop = 215;
  await fireEvent.scroll(preview);
  cleanup();
  editor('tree-a', tree);
  const resumed = await screen.findByDisplayValue<HTMLTextAreaElement>('Restored');
  await waitFor(() => expect(resumed.scrollTop).toBe(215));
  expect([resumed.selectionStart, resumed.selectionEnd]).toEqual([1, 4]);
  await fireEvent.keyDown(resumed, { key: 'Escape' });
  expect(document.activeElement).toBe(screen.getByText('src/a'));
  await fireEvent.click(screen.getByRole('button', { name: 'Close Files at main' }));
  cleanup();
  editor('tree-a', tree);
  await screen.findByText('src/');
});

it('stops restoring the tree scroll position when the reader takes over', async () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  const tree = { kind: 'tree', ref: revision } as const;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('op=blob')
    ? Response.json('many lines\n'.repeat(200))
    : Response.json({ revision, entries: [{ path: 'a', kind: 'blob' }] })));
  const first = editor('tree-reader', tree);
  await fireEvent.click(await screen.findByText('a'));
  const field = await screen.findByLabelText('File contents');
  field.scrollTop = 320;
  await fireEvent.scroll(field);
  first.unmount();

  editor('tree-reader', tree);
  const reading = await screen.findByLabelText('File contents');
  await waitFor(() => expect(reading.scrollTop).toBe(320));
  expect(frames.length).toBeGreaterThan(0);
  await fireEvent.keyDown(reading, { key: 'PageDown' });
  reading.scrollTop = 580;
  for (let i = 0; i < 2; i++) frames.splice(0).forEach(frame => frame(0));
  expect(reading.scrollTop).toBe(580);
});

it('repeats the chosen line-history range after remounting the inspection', async () => {
  const lines = { kind: 'lines', target: { ref: revision, path: 'src/a', start: 1, end: 1 } } as const;
  const fetcher = vi.fn(async (_url: string) => Response.json({ rows: [] }));
  vi.stubGlobal('fetch', fetcher);
  const first = editor('line-review', lines);
  await fireEvent.input(screen.getByLabelText('End line'), { target: { value: '7' } });
  await fireEvent.click(screen.getByText('Show line history'));
  first.unmount();
  editor('line-review', lines);
  await screen.findByText('Line history');
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('op=line-history');
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('start=1&end=7');
});

it('follows a reviewed stash by object and file source, without substituting its replacement', async () => {
  const stash = { kind: 'stash', id: 'new' } as const;
  const newer = { id: 'new', title: 'New', slot: 'stash@{0}' };
  const older = { id: 'old', title: 'Old', slot: 'stash@{1}' };
  let entries = [newer, older];
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('mode=file')) return Response.json(patch);
    if (url.includes('op=show')) return Response.json({
      files: ['staged', 'unstaged'].map(source => ({ path: 'a.txt', source, status: 'M' }))
    });
    return Response.json(entries);
  });
  vi.stubGlobal('fetch', fetcher);
  const first = editor('stash-review', stash);
  await screen.findByText('unstaged');
  await fireEvent.click(screen.getByText('Old'));
  await waitFor(() => expect(document.querySelector('.stash-row[aria-pressed=true]')?.textContent).toContain('Old'));
  await fireEvent.click(await screen.findByText('unstaged'));
  first.unmount();
  entries = [{ ...older, slot: 'stash@{0}' }];
  const second = editor('stash-review', stash);
  await waitFor(() => expect(document.querySelector('.stash-file[aria-pressed=true]')?.textContent).toContain('unstaged'));
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('id=old&mode=file&file=a.txt&source=unstaged');
  second.unmount();
  entries = [newer];
  editor('stash-review', stash);
  await screen.findByText('That stash is no longer available.');
  expect(document.querySelector('.stash-row[aria-pressed=true]')).toBeNull();
  cleanup();
  toolTabs.open('stash-review', stash);
  editor('stash-review', stash);
  await screen.findByText('unstaged');
  expect(document.querySelector('.stash-row[aria-pressed=true]')?.textContent).toContain('New');
});

it('restores the working comparison by path while reloading the changed file list', async () => {
  const working = { kind: 'working', id: revision, label: 'main' } as const;
  let paths = ['first', 'second'];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('mode=files')
    ? { files: paths.map(path => ({ path, status: 'M' })) } : patch)));
  const first = editor('working-review', working);
  await fireEvent.click(await screen.findByText('second'));
  first.unmount();
  paths = ['added', 'first', 'second'];
  editor('working-review', working);
  await screen.findByText('added');
  expect(document.querySelector('.files [aria-pressed=true]')?.textContent).toContain('second');
});

it('keeps the comparison direction, inspected commit and merge parent together', async () => {
  const comparison = {
    kind: 'commits', from: 'topic', to: 'main',
    summary: { from: revision, to: 'b'.repeat(40), fromLabel: 'topic', toLabel: 'main', leftCount: 2, rightCount: 1, pageSize: 1 }
  } as const;
  const fetcher = vi.fn(async (url: string) => {
    const params = new URL(url, location.origin).searchParams;
    const side = params.get('side');
    if (side) {
      const first = side === 'left' && !Number(params.get('offset'));
      const subject = first ? 'Newest' : side === 'left' ? 'Merge topic' : 'Main change';
      return Response.json({ rows: [{ side, id: first ? 'c'.repeat(40) : side === 'left' ? revision : comparison.summary.to,
        subject }], nextOffset: first ? 1 : null });
    }
    if (url.includes('parents')) return Response.json({ parents: ['one', 'two'] });
    if (url.includes('/diff?')) return new Response(patch.text);
    if (url.includes('/files?')) {
      const page = Number(params.get('filePage'));
      return Response.json({ files: ['first', 'second'].map(name => ({ path: name + page, status: 'M' })), page, pages: 2 });
    }
    return Response.json({ files: [] });
  });
  vi.stubGlobal('fetch', fetcher);
  const first = editor('comparison', comparison);
  const left = screen.getByRole('button', { name: /Only in topic/ });
  await fireEvent.click(left);
  await fireEvent.keyDown(await screen.findByTitle('Newest'), { key: 'ArrowDown' });
  await waitFor(() => expect(screen.getByTitle('Merge topic').getAttribute('aria-pressed')).toBe('true'));
  await fireEvent.change(await screen.findByLabelText('Compare with parent'), { target: { value: 'two' } });
  await fireEvent.click(await screen.findByRole('button', { name: /second0/ }));
  await fireEvent.keyDown(screen.getByRole('button', { name: /second0/ }), { key: 'F8' });
  await fireEvent.keyDown(await screen.findByRole('button', { name: /first1/ }), { key: 'ArrowDown' });
  await fireEvent.keyDown(left, { key: 'ArrowRight' });
  await fireEvent.click(await screen.findByTitle('Main change'));
  await fireEvent.click(await screen.findByRole('button', { name: /second0/ }));
  first.unmount();
  editor('comparison', comparison);
  expect((await screen.findByTitle('Main change')).getAttribute('aria-pressed')).toBe('true');
  expect((await screen.findByRole('button', { name: /second0/ })).getAttribute('aria-pressed')).toBe('true');
  const right = screen.getByRole('button', { name: /Only in main/ });
  expect(document.activeElement).toBe(right);
  await fireEvent.keyDown(right, { key: 'ArrowLeft' });
  expect((await screen.findByTitle('Merge topic')).getAttribute('aria-pressed')).toBe('true');
  expect((await screen.findByRole('button', { name: /second1/ })).getAttribute('aria-pressed')).toBe('true');
  expect((await screen.findByLabelText('Compare with parent') as HTMLSelectElement).value).toBe('two');
  expect(fetcher.mock.calls.filter(([url]) => url.includes('/files?')).at(-1)?.[0]).toContain('parent=two');
  await fireEvent.click(right);
  expect((await screen.findByRole('button', { name: /second0/ })).getAttribute('aria-pressed')).toBe('true');
  expect((await screen.findByLabelText('Compare with parent') as HTMLSelectElement).value).toBe('one');
});

it('ignores late file pages and retires both previews on a new destination or count', async () => {
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const params = new URL(url, location.origin).searchParams;
    const side = params.get('side');
    if (side) return Response.json({ rows: [{ id: side + '-oid', subject: side, side }] });
    if (params.get('mode') === 'parents') return Response.json({ parents: [] });
    if (params.get('filePage') === '1') return delayed;
    if (url.includes('/diff?')) return new Response(patch.text);
    if (url.includes('/files?')) return Response.json({ files: [{ path: 'single.txt' }], pages: 2 });
    return Response.json({ files: [] });
  }));
  const props = { checkout: 'scoped', local: revision, other: 'b'.repeat(40), localLabel: 'main', otherLabel: 'one',
    preferredSide: 'left' as const, counts: { ahead: 2, behind: 1 } };
  const { rerender } = render(RevisionReview, props);
  const right = screen.getByRole('button', { name: /Incoming commits/ });
  const left = screen.getByRole('button', { name: /Outgoing commits/ });
  await fireEvent.click(await screen.findByTitle('left'));
  await fireEvent.click(await screen.findByRole('button', { name: 'Next files' }));
  right.focus();
  await fireEvent.click(right);
  await fireEvent.click(await screen.findByTitle('right'));
  finish(Response.json({ files: [{ path: 'obsolete.txt' }] }));
  await screen.findByRole('button', { name: /single.txt/ });
  expect(screen.queryByText('obsolete.txt')).toBeNull();
  expect(document.activeElement).toBe(right);
  await rerender({ ...props, otherLabel: 'two' });
  expect((await screen.findByTitle('left')).getAttribute('aria-pressed')).toBe('false');
  await fireEvent.click(right);
  expect((await screen.findByTitle('right')).getAttribute('aria-pressed')).toBe('false');
  await fireEvent.click(left);
  await fireEvent.click(await screen.findByTitle('left'));
  await rerender({ ...props, otherLabel: 'two', counts: { ahead: 4, behind: 1 } });
  expect((await screen.findByTitle('left')).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByText('All changes since common ancestor').getAttribute('aria-pressed')).toBe('true');
});

it('routes change and file shortcuts from the strip only to the selected review', async () => {
  const checkout = 'strip-keys';
  const files = ['first.txt', 'second.txt', 'third.txt'].map(path => ({ path, status: 'M' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const params = new URL(url, location.origin).searchParams;
    const mode = params.get('mode');
    if (mode === 'commits') return Response.json({ rows: [] });
    if (mode === 'files' || mode === 'split') return Response.json({ files, base: revision, to: 'b'.repeat(40) });
    if (mode === 'file') return Response.json({ text: '@@ -1 +1 @@\n-old\n+one\n@@ -20 +20 @@\n-next\n+two\n' });
    return Response.json([{ id: revision, title: 'Saved edits', slot: 'stash@{0}' }]);
  }));
  toolTabs.open(checkout, { kind: 'commits', from: 'topic', to: 'main',
    summary: { from: revision, to: 'b'.repeat(40), fromLabel: 'topic', toLabel: 'main', leftCount: 1, rightCount: 1, pageSize: 100 } });
  toolTabs.open(checkout, { kind: 'working', id: revision, label: 'topic' });
  editor(checkout, { kind: 'stash' });
  const [comparison, working, stash] = screen.getAllByRole('tab');
  const filter = screen.getByLabelText('Find stashes');
  await screen.findByText('Saved edits');
  filter.focus();
  expect(await fireEvent.keyDown(filter, { key: 'F8' })).toBe(true);
  expect(document.activeElement).toBe(filter);
  await fireEvent.click(stash);
  await fireEvent.keyDown(stash, { key: 'F8' });
  const ready = () => waitFor(() =>
    expect(screen.getByRole('button', { name: 'Next change' }).hasAttribute('disabled')).toBe(false));
  for (const tab of [stash, comparison, working]) {
    if (tab !== stash) await fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    if (tab === stash) expect(document.activeElement?.getAttribute('title')).toBe('first.txt');
    else expect(document.activeElement).toBe(tab);
    await ready();
    await fireEvent.click(tab);
    expect(await fireEvent.keyDown(tab, { key: 'Tab' })).toBe(true);
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
      expect(await fireEvent.keyDown(tab, { key: 'F8', [modifier]: true })).toBe(true);
    }
    await fireEvent.keyDown(tab, { key: 'F7' });
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Diff content' }));
    expect(screen.getByRole('button', { name: 'Next change' }).hasAttribute('disabled')).toBe(false);
    await fireEvent.keyDown(document.activeElement!, { key: 'F7' });
    expect(screen.getByRole('button', { name: 'Next change' }).hasAttribute('disabled')).toBe(true);
    await fireEvent.click(tab);
    await fireEvent.keyDown(tab, { key: 'F7', shiftKey: true });
    expect(screen.getByRole('button', { name: 'Next change' }).hasAttribute('disabled')).toBe(false);
    await fireEvent.click(tab);
    await fireEvent.keyDown(tab, { key: 'F8' });
    expect(document.activeElement?.getAttribute('title')).toBe('second.txt');
    await ready();
    await fireEvent.click(tab);
    await fireEvent.keyDown(tab, { key: 'F8', shiftKey: true });
    expect(document.activeElement?.getAttribute('title')).toBe('first.txt');
    await ready();
    await fireEvent.click(tab);
    expect(document.activeElement).toBe(tab);
  }
  await fireEvent.keyDown(working, { key: 'f', ctrlKey: true });
  expect(document.activeElement).toBe(await screen.findByRole('searchbox', { name: 'Find in diff' }));
});
