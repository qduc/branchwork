import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { preferences } from '../../stores/preferences.svelte';
import { parsePatch } from '../../git/patch';
import { fileSources } from './diffSyntax';
import DiffViewer from './DiffViewer.svelte';

let highlights: Map<string, Set<StaticRange>>;
let observers: { node: Element; report: (visible: boolean) => void }[];

beforeEach(() => {
  highlights = new Map();
  observers = [];
  vi.stubGlobal('Highlight', class extends Set {});
  vi.stubGlobal('CSS', { highlights });
  preferences.setDiffLayout('unified');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  preferences.setDiffLayout('auto');
});

const text = (range: StaticRange) => {
  const live = document.createRange();
  live.setStart(range.startContainer, range.startOffset);
  live.setEnd(range.endContainer, range.endOffset);
  return live.toString();
};
const colored = (kind: string) => [...highlights.get(`syntax-${kind}`) ?? []].map(text);
const total = () => [...highlights.values()].reduce((sum, set) => sum + set.size, 0);

const patch = '@@ -1,2 +1,2 @@\n const a = 1;\n-return load("old", a);\n+return load("new", a);\n';

it('colors code without changing line elements, text or the changed-word marks', async () => {
  const { container } = render(DiffViewer, { patch, file: 'src/a.ts' });
  const before = container.querySelector('.patch-hunk')!.innerHTML;
  await waitFor(() => expect(colored('keyword')).toEqual(['return', 'const', 'return']));
  // The changed word splits the string into three text nodes; the color still covers all of it.
  expect(container.querySelector('.del .word-change')?.textContent).toBe('old');
  expect(colored('string')).toEqual(['"old"', '"new"']);
  expect(container.querySelector('.patch-hunk')!.innerHTML).toBe(before);
});

it('keeps prose plain and retires colors when the file or layout changes', async () => {
  const { rerender, unmount } = render(DiffViewer, { patch, file: 'a.ts' });
  await waitFor(() => expect(colored('keyword')).toHaveLength(3));
  await fireEvent.click(screen.getByRole('button', { name: 'Side by side' }));
  // The shared context line now appears once on each side.
  await waitFor(() => expect(colored('keyword')).toHaveLength(4));
  await rerender({ patch, file: 'README.md' });
  await tick();
  expect(total()).toBe(0);
  await rerender({ patch, file: 'a.ts' });
  await waitFor(() => expect(total()).toBeGreaterThan(0));
  unmount();
  expect(total()).toBe(0);
});

it('reads each side separately', async () => {
  render(DiffViewer, { file: 'a.ts', patch: '@@ -5,2 +5,2 @@\n-let a = `open\n+let a = 1;\n const b = 2;\n' });
  // The removed line leaves a string open, but the new side is still code.
  await waitFor(() => expect(colored('keyword')).toContain('const'));
});

const old = '/**\n * Notes\n * return it for the user\n */\nconst a = 1;\nconst b = 2;\n';
const inside = 'index 1234567..89abcde 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -3,3 +3,3 @@\n  * return it for the user\n  */\n-const a = 1;\n+const a = 5;\n';
const serve = (body: unknown) => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

it('reads the old file so a hunk that starts inside a comment is colored correctly', async () => {
  const fetch = serve(old);
  render(DiffViewer, { file: 'a.ts', checkout: 'one', patch: inside });
  await waitFor(() => expect(colored('number')).toEqual(['1', '5']));
  expect(colored('comment').join('\n')).toContain('* return it for the user');
  expect(colored('keyword')).toEqual(['const', 'const']);
  expect(fetch).toHaveBeenCalledOnce();
  expect(String(fetch.mock.calls[0][0])).toContain('op=object&id=1234567');
});

it.each([['missing', null], ['different', 'something else\n'.repeat(9)]])('falls back to the hunk when the old file is %s', async (_name, body) => {
  serve(body);
  render(DiffViewer, { file: 'a.ts', checkout: 'one', patch: inside });
  await waitFor(() => expect(colored('number')).toEqual(['1', '5']));
});

it('does not read a file it cannot color or already shows from the first line', async () => {
  const fetch = serve(old);
  const { rerender } = render(DiffViewer, { file: 'a.txt', checkout: 'one', patch: inside });
  await rerender({ file: 'a.ts', checkout: 'one', patch: `index 1234567..89abcde 100644\n${patch}` });
  await waitFor(() => expect(colored('keyword')).toHaveLength(3));
  expect(fetch).not.toHaveBeenCalled();
});

it('stops reading when the reader moves to another diff', async () => {
  const fetch = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', fetch);
  const { unmount } = render(DiffViewer, { file: 'a.ts', checkout: 'one', patch: inside });
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  const signal = fetch.mock.calls[0][1]!.signal!;
  expect(signal.aborted).toBe(false);
  unmount();
  expect(signal.aborted).toBe(true);
});

it('leaves no stray failure when the reader moves on while only one side is shown', async () => {
  const lines = 20_000;
  const fetch = serve('const a = [1, "b"];\n'.repeat(lines));
  const failed = vi.fn((_error: unknown) => {});
  process.on('unhandledRejection', failed);
  try {
    const { unmount } = render(DiffViewer, { file: 'a.ts', checkout: 'one',
      patch: `index 1234567..89abcde 100644\n@@ -${lines},1 +${lines},2 @@\n const a = [1, "b"];\n+const c = 2;\n` });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 20));
    unmount();
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(failed).not.toHaveBeenCalled();
  } finally { process.off('unhandledRejection', failed); }
});

it('rebuilds both sides across insertions, deletions and a missing final newline', () => {
  const text = 'a\nb\nc\nd\ne';
  const { hunks } = parsePatch('@@ -1,0 +2 @@\n+new\n@@ -3 +3,0 @@\n-c\n@@ -5 +5 @@\n-e\n\\ No newline at end of file\n+E\n');
  const sources = fileSources(text, hunks)!;
  expect(sources.after.text).toBe('a\nnew\nb\nd\nE\n');
  for (const side of ['before', 'after'] as const) {
    expect(sources[side].starts.size).toBe(2);
    for (const [line, start] of sources[side].starts) expect(sources[side].text.startsWith(line.text, start)).toBe(true);
  }
  expect(fileSources('a\nb\n', hunks)).toBeUndefined();
});

it('only holds colors for the part of a large diff near the reader', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(node: Element) { observers.push({ node, report: isIntersecting => this.callback([{ isIntersecting }]) }); }
    disconnect() {}
  });
  render(DiffViewer, { patch, file: 'a.ts' });
  await tick();
  expect(total()).toBe(0);
  observers[0].report(true);
  await waitFor(() => expect(total()).toBeGreaterThan(0));
  observers[0].report(false);
  expect(total()).toBe(0);
});

it('leaves the diff plain and usable when the webview has no custom highlights', async () => {
  vi.stubGlobal('Highlight', undefined);
  const { container } = render(DiffViewer, { patch, file: 'a.ts' });
  await tick();
  expect(container.querySelector('.del code')?.textContent).toBe('return load("old", a);');
  expect(highlights.size).toBe(0);
});
