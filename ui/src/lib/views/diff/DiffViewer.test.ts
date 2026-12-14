import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { preferences } from '../../stores/preferences.svelte';
import DiffViewer from './DiffViewer.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  preferences.setDiffLayout('auto');
});

it('navigates individual changes in one hunk and preserves the location across layouts', async () => {
  preferences.setDiffLayout('unified');
  const patch = 'diff --git a/file.txt b/file.txt\n@@ -1,4 +1,4 @@\n-old first\n+new first\n context\n-old second\n+new second\n end\n';
  const { container } = render(DiffViewer, { patch, file: 'file.txt' });
  const previous = screen.getByRole<HTMLButtonElement>('button', { name: 'Previous change' });
  const next = screen.getByRole<HTMLButtonElement>('button', { name: 'Next change' });
  const content = screen.getByRole('region', { name: 'Diff content' });

  expect(previous.disabled).toBe(true);
  expect(screen.getByText('2 changes')).toBeTruthy();
  await fireEvent.click(next);
  expect(document.activeElement).toBe(content);
  expect(container.querySelector('.unified-lines .current-change')?.textContent).toContain('old first');

  await fireEvent.keyDown(content, { key: 'F7' });
  expect(container.querySelector('.unified-lines .current-change')?.textContent).toContain('old second');
  expect(next.disabled).toBe(true);

  await fireEvent.click(screen.getByRole('button', { name: 'Side by side' }));
  expect(container.querySelector('.split .diff-pair.current-change')?.textContent).toContain('new second');

  await fireEvent.keyDown(content, { key: 'F7', shiftKey: true });
  expect(container.querySelector('.split .diff-pair.current-change')?.textContent).toContain('new first');
  expect(previous.disabled).toBe(true);
});

it('keeps the chosen layout and both revision names available when a pane narrows', async () => {
  let resize!: (width: number) => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(report: (entries: { contentRect: { width: number } }[]) => void) {
      resize = width => report([{ contentRect: { width } }]);
    }
    observe() {}
    disconnect() {}
  });
  const beforeLabel = 'feature/navigation before rebase';
  const afterLabel = 'feature/navigation after rebase';
  const patch = '@@ -9999,2 +9999 @@\n-deleted\n unchanged\n';
  const { container } = render(DiffViewer, { patch, readonly: true, beforeLabel, afterLabel });
  resize(800);
  await tick();
  expect(container.querySelector('.split-lines')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Side by side' }));
  resize(180);
  await tick();
  expect(container.querySelector('.split-lines')).toBeTruthy();
  expect(screen.getByTitle(beforeLabel).textContent).toBe(beforeLabel);
  expect(screen.getByTitle(afterLabel).textContent).toBe(afterLabel);
  expect(screen.getByRole('region', { name: 'Diff content' }).style.getPropertyValue('--diff-gutter')).toBe('6ch');
  await fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
  expect(container.querySelector('.unified-lines')).toBeTruthy();
});

it('filters read-only views without changing the remaining line numbers or hiding metadata', async () => {
  const patch = '@@ -1,2 +1,2 @@\n preserved context\n-old text\n+new text\n' +
    '@@ -10 +12 @@\n-has  spaces\n+has spaces\n' +
    '@@ -20 +22 @@\n-keep  trailing marker\n+keep trailing marker\n\\ No newline at end of file\n';
  const { container } = render(DiffViewer, { patch, readonly: true, oninspect: () => {} });
  await fireEvent.click(screen.getByRole('button', { name: 'Diff display options' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Collapse unchanged lines' }));
  expect(screen.queryByText('preserved context')).toBeNull();
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Hide whitespace-only changes' }));
  expect(screen.queryByText('has spaces')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'After line 22' }).length).toBeGreaterThan(0);
  // Word-level highlights split the line into text nodes; verify the whole line stays literal.
  expect(Array.from(container.querySelectorAll('.add code')).some(code => code.textContent === 'new text')).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(screen.getAllByText('has spaces').length).toBeGreaterThan(0);
  await fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
  expect(screen.getAllByText('preserved context').length).toBeGreaterThan(0);
});

it('restores the same hunk after a refresh and clears the position if that hunk changed', async () => {
  const first = '@@ -1 +1 @@\n-before first\n+after first\n';
  const second = '@@ -9 +9 @@\n-before second\n+after second\n';
  const { container, rerender } = render(DiffViewer, { patch: first + second, file: 'local.ts', readingKey: 'checkout-a-local.ts-unstaged' });
  const viewport = screen.getByRole('region', { name: 'Diff content' });
  const rectangle = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
  viewport.getBoundingClientRect = () => rectangle(0, 100);
  const hunks = container.querySelectorAll<HTMLElement>('[data-hunk-index]');
  hunks[0].getBoundingClientRect = () => rectangle(-viewport.scrollTop, 100 - viewport.scrollTop);
  hunks[1].getBoundingClientRect = () => rectangle(100 - viewport.scrollTop, 170 - viewport.scrollTop);
  viewport.scrollTop = 112;
  await fireEvent.scroll(viewport);
  await rerender({ patch: first.replace('after first', 'fixed first') + second });
  expect(viewport.scrollTop).toBe(112);
  await rerender({ patch: first + second.replace('after second', 'different change at the same lines') });
  expect(viewport.scrollTop).toBe(0);
});

it.each([false, true])('continues change navigation at the neighboring hunk after a whole-hunk edit (staged=%s)', async staged => {
  const first = '@@ -1 +1 @@\n-a\n+A\n';
  const second = '@@ -10 +10 @@\n-b\n+B\n';
  const third = '@@ -20 +20 @@\n-c\n+C\n';
  const { rerender } = render(DiffViewer, {
    patch: first + second + third, file: 'local.ts', readingKey: 'local-edit', staged,
    onstage: async () => { await rerender({ patch: edit().length === 3 ? first + third : first }); }
  });
  const edit = () => screen.getAllByRole('button', { name: staged ? 'Unstage hunk' : 'Stage hunk' });
  const viewport = screen.getByRole('region', { name: 'Diff content' });
  await fireEvent.click(edit()[1]);
  expect(await screen.findByText('2 of 2')).toBeTruthy();
  expect(document.activeElement).toBe(viewport);
  await fireEvent.keyDown(viewport, { key: 'F7', shiftKey: true });
  expect(screen.getByText('1 of 2')).toBeTruthy();
  await fireEvent.click(edit()[1]);
  expect(await screen.findByText('1 of 1')).toBeTruthy();
});

it('steps through matching diff lines in either direction and returns focus on Escape', async () => {
  const patch = '@@ -1,2 +1,2 @@\n same word\n-old\n+new WORD\n';
  const { container } = render(DiffViewer, { patch, readonly: true });
  const viewport = screen.getByRole('region', { name: 'Diff content' });
  const current = () => container.querySelector('.unified-lines .current-match')?.textContent;
  await fireEvent.keyDown(viewport, { key: 'f', ctrlKey: true });
  const input = screen.getByRole('searchbox', { name: 'Find in diff' });
  expect(document.activeElement).toBe(input);
  await fireEvent.input(input, { target: { value: 'word' } });
  expect(current()).toContain('same word');
  expect(screen.getByText('1 of 2')).toBeTruthy();
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(current()).toContain('new WORD');
  await fireEvent.click(screen.getByRole('button', { name: 'Next matching line' }));
  expect(current()).toContain('same word');
  await fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  expect(current()).toContain('new WORD');
  await fireEvent.input(input, { target: { value: 'missing' } });
  expect(screen.getByText('No matches')).toBeTruthy();
  expect(current()).toBeUndefined();
  await fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(document.activeElement).toBe(viewport);
});

it('identifies binary patches and disables text search for them', () => {
  render(DiffViewer, { patch: 'diff --git a/x b/x\nBinary files a/x and b/x differ\n', readonly: true });
  expect(screen.getByText(/Binary file changed/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Find in diff' }).disabled).toBe(true);
});

it('keeps large diffs navigable without offering a write on a partly shown hunk', async () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const onstage = vi.fn();
  const patch = 'diff --git a/f b/f\nindex 123..456 100644\n@@ -1,2 +1,502 @@\n-old\n' +
    '+added\n'.repeat(500) + ' context\n+last change\n';
  const { container, rerender } = render(DiffViewer, { patch, file: 'f', onstage });
  const viewer = screen.getByRole('region', { name: 'Diff content' });
  const stage = screen.getByRole<HTMLButtonElement>('button', { name: 'Stage hunk' });
  expect(stage.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toContain('Rendering large diff');
  expect(container.textContent).not.toContain('last change');
  await fireEvent.keyDown(viewer, { key: 'F7' });
  await fireEvent.keyDown(viewer, { key: 'F7' });
  expect(screen.getByText('2 of 2')).toBeTruthy();
  await fireEvent.keyDown(viewer, { key: 'f', ctrlKey: true });
  await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'last change' } });
  expect(screen.getByText('1 of 1')).toBeTruthy();
  for (const callback of [...frames.values()]) callback(0);
  await tick();
  expect(container.querySelector('.current-match.current-change')?.textContent).toContain('last change');
  expect(stage.disabled).toBe(false);
  await fireEvent.click(stage);
  expect(onstage).toHaveBeenCalledWith(0);
  await rerender({ patch: patch + '+another line\n', file: 'second' });
  expect(screen.getByRole('status').textContent).toContain('Rendering large diff');
  const pending = id;
  await rerender({ patch: '@@ -1 +1 @@\n-old\n+new\n', file: 'third' });
  expect(frames.has(pending)).toBe(false);
  expect(container.textContent).not.toContain('last change');
  expect(container.querySelector('.add')?.textContent).toContain('new');
});

it('marks the changed words inside a paired change in both layouts', async () => {
  preferences.setDiffLayout('unified');
  const patch = '@@ -1,4 +1,4 @@\n context\n-return value;\n+return result;\n-old first\n+new first\n';
  const { container, rerender } = render(DiffViewer, { patch, readonly: true });
  const marks = () => Array.from(container.querySelectorAll('.diff-code .word-change')).map(node => node.textContent);
  expect(marks()).toEqual(['value', 'result', 'old', 'new']);
  // The highlight is presentation only: the line text stays verbatim for copy and selection.
  expect(container.querySelector('.diff-code.del code')?.textContent).toBe('return value;');
  await fireEvent.click(screen.getByRole('button', { name: 'Side by side' }));
  await tick();
  expect(Array.from(container.querySelectorAll('.del .word-change')).map(node => node.textContent)).toEqual(['value', 'old']);
  expect(Array.from(container.querySelectorAll('.add .word-change')).map(node => node.textContent)).toEqual(['result', 'new']);
  await rerender({ patch });
  expect(marks()).toEqual(['value', 'result', 'old', 'new']);
});

it('leaves whitespace-only and unrelated rewrites to the line background', async () => {
  preferences.setDiffLayout('unified');
  const patch = '@@ -1,6 +1,6 @@\n-whas  spaces\n+whas spaces\n-abc\n+xyz\n-  foo bar\n+  baz qux\n';
  const { container } = render(DiffViewer, { patch, readonly: true });
  expect(container.querySelector('.word-change')).toBeNull();
});

it('keeps patch text literal and uses original body indices for line staging across layouts', async () => {
  preferences.setDiffLayout('split');
  const patch = 'index 123..456 100644\n@@ -1,2 +1,3 @@\n-old\n+<img src="example">\n+second\n context\n';
  let finish!: () => void;
  const onstagelines = vi.fn(() => new Promise<void>(resolve => finish = resolve));
  const { container } = render(DiffViewer, { patch, onstagelines });
  expect(container.querySelector('img')).toBeNull();
  const added = screen.getByRole('button', { name: 'Added line 2, second' });
  expect(added.textContent).toBe('2 second');
  expect(added.querySelector('code')?.textContent).toBe('second');
  await fireEvent.click(screen.getByText('second'));
  expect(screen.getByText('1 line selected')).toBeTruthy();
  await fireEvent.click(screen.getByText('old'));
  expect(screen.getByText('2 lines selected')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Unified' }));
  expect(screen.getByRole('button', { name: 'Added line 2, second', pressed: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Added line 1, <img src="example">', pressed: false })).toBeTruthy();
  const removed = screen.getByRole<HTMLButtonElement>('button', { name: 'Removed line 1, old' });
  await fireEvent.click(screen.getByRole('button', { name: 'Stage selected lines' }));
  expect(onstagelines).toHaveBeenCalledWith(0, [0, 2]);
  expect(removed.disabled).toBe(true);
  finish();
  await waitFor(() => expect(removed.disabled).toBe(false));
});

it('scrolls to a search result in the final batch unless the reader has moved on', async () => {
  let append!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { append = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const scroll = vi.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    const patch = '@@ -0,0 +1,401 @@\n' + '+line\n'.repeat(400) + '+last result\n';
    const { rerender } = render(DiffViewer, { patch, file: 'f', readonly: true });
    const viewer = screen.getByRole('region', { name: 'Diff content' });
    await fireEvent.keyDown(viewer, { key: 'f', ctrlKey: true });
    const input = screen.getByRole('searchbox');
    await fireEvent.input(input, { target: { value: 'last result' } });
    expect(scroll).not.toHaveBeenCalled();
    append(0);
    await tick();
    await tick();
    expect(scroll.mock.contexts).toEqual([viewer.querySelector('.current-match')]);
    expect(document.activeElement).toBe(input);

    await rerender({ patch: patch.replace('last result', 'other result'), file: 'g' });
    await fireEvent.input(input, { target: { value: 'other result' } });
    await fireEvent.wheel(viewer);
    append(0);
    await tick();
    await tick();
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
  }
});

it.each(['unified', 'split'] as const)('keeps blank rows in native %s selections across a render boundary', async layout => {
  preferences.setDiffLayout(layout);
  const patch = '@@ -0,0 +1,323 @@\n' + '+line\n'.repeat(318) + '+before\n+\n+\n+ \t \n+after\n';
  const { container } = render(DiffViewer, { patch, readonly: true });
  await screen.findByText('after');
  const code = Array.from(container.querySelectorAll('.add code')).slice(318);
  expect(code.map(row => row.textContent)).toEqual(['before', '', '', ' \t ', 'after']);
  expect(code.map(row => !!row.querySelector('br'))).toEqual([false, true, true, false, false]);
});

it('keeps line inspection on the requested side across a render boundary', async () => {
  preferences.setDiffLayout('split');
  const oninspect = vi.fn();
  const patch = '@@ -1,321 +1,321 @@\n' + ' same\n'.repeat(319) + '-old\n+new\n end\n';
  const { container } = render(DiffViewer, { patch, readonly: true, inspectBefore: true, oninspect });
  const start = container.querySelector<HTMLButtonElement>('[aria-label="Before line 320"]')!;
  await fireEvent.click(start);
  await screen.findAllByText('end');
  await fireEvent.keyDown(start, { key: 'ArrowDown', shiftKey: true });
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Before line 321');
  expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(screen.getByText('Inspect lines'));
  expect(oninspect).toHaveBeenCalledWith('before', 320, 321);
});

it('follows End through pending batches without replacing a focused line in a later hunk', async () => {
  let append!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { append = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const patch = 'index 123..456 100644\n@@ -1 +1 @@\n-old\n+new\n@@ -10 +10,1801 @@\n-before\n' + '+change\n'.repeat(1801);
  const { container } = render(DiffViewer, { patch, onstagelines: vi.fn() });
  const viewport = screen.getByRole('region', { name: 'Diff content' });
  const first = container.querySelector<HTMLButtonElement>('button[aria-label="Removed line 10, before"]')!;
  Object.defineProperty(viewport, 'scrollHeight', { get: () => viewport.querySelectorAll('.diff-code').length * 21 });
  await tick();
  await fireEvent.keyDown(viewport, { key: 'End', ctrlKey: true });
  const partial = viewport.scrollTop;
  first.focus();
  append(0);
  await tick();
  await tick();
  expect(document.activeElement).toBe(first);
  expect(viewport.scrollTop).toBeGreaterThan(partial);
  expect(viewport.scrollTop).toBe(viewport.scrollHeight);
  await fireEvent.keyDown(viewport, { key: 'Home' });
  viewport.scrollTop = 0;
  append(0);
  await tick();
  expect(viewport.scrollTop).toBe(0);
});
