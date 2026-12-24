import type { ParsedPatch, PatchHunk, PatchLine } from '../../git/patch';
import type { SyntaxKind, SyntaxTree } from '../../git/syntax';

export type DiffSide = 'before' | 'after';
export interface DiffCode { code: HTMLElement; line: PatchLine; side: DiffSide }
export type ReadBlob = (id: string, signal: AbortSignal) => Promise<string | null>;

// Minified lines would add thousands of ranges to a single row.
const MAX_LINE = 1500;
const MAX_SIDE = 4 * 1024 * 1024;

type Starts = Map<PatchLine, number>;
interface Source { text: string; starts: Starts }
type Sources = Record<DiffSide, Source>;
type Parsed = { tree: SyntaxTree; starts: Starts } | undefined;

const loadSyntax = () => import('../../git/syntax');
const onSide = (line: PatchLine, side: DiffSide) =>
  line.kind === 'context' || line.kind === (side === 'before' ? 'del' : 'add');

// Each side is its own text. Interleaving removed and added lines would let an
// unfinished string or comment on one side recolor the other.
function hunkSource(hunk: PatchHunk, side: DiffSide): Source {
  const parts: string[] = [];
  const starts: Starts = new Map();
  let length = 0;
  for (const line of hunk.unified) {
    if (!onSide(line, side)) continue;
    starts.set(line, length);
    parts.push(line.text, '\n');
    length += line.text.length + 1;
  }
  return { text: parts.join(''), starts };
}

// Rebuild both sides from the old file, ending at the last hunk. A hunk alone
// cannot tell whether it starts inside a comment, string or <script>. Returns
// nothing unless every shown line matches, so a stale read never misplaces color.
export function fileSources(old: string, hunks: PatchHunk[]): Sources | undefined {
  const before: Starts = new Map();
  const after: Starts = new Map();
  const parts: string[] = [];
  let length = 0;
  let position = 0;
  let copied = 0;
  let row = 1;
  const append = (text: string) => { parts.push(text); length += text.length; };
  for (const hunk of hunks) {
    const [, start, count] = /^@@ -(\d+)(?:,(\d+))? /.exec(hunk.header) ?? [];
    // With no old lines, Git names the line before the insertion.
    const first = Number(start) + (count === '0' ? 1 : 0);
    while (row < first) {
      const next = old.indexOf('\n', position);
      if (next < 0) return;
      position = next + 1;
      row++;
    }
    if (row !== first) return;
    append(old.slice(copied, position));
    for (const line of hunk.unified) {
      if (onSide(line, 'before')) {
        const end = position + line.text.length;
        if (!old.startsWith(line.text, position) || (end < old.length && old[end] !== '\n')) return;
        before.set(line, position);
        position = end + 1;
        row++;
      }
      if (onSide(line, 'after')) {
        after.set(line, length);
        append(line.text + '\n');
      }
    }
    copied = position;
  }
  return { before: { text: old.slice(0, position), starts: before }, after: { text: parts.join(''), starts: after } };
}

function textPosition(code: HTMLElement) {
  // Changed words split a line into several text nodes. Offsets only advance.
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  let base = 0;
  return (offset: number) => {
    while (node && offset > base + node.length) {
      base += node.length;
      node = walker.nextNode() as Text | null;
    }
    return node && { node, offset: offset - base };
  };
}

async function syntaxRanges(codes: DiffCode[], parsed: Parsed) {
  const ranges: [SyntaxKind, StaticRange][] = [];
  if (!parsed) return ranges;
  const { syntaxTokens } = await loadSyntax();
  const lines = codes.map(({ code, line }) => {
    const start = parsed.starts.get(line)!;
    return { code, start, end: start + line.text.length, position: undefined as ReturnType<typeof textPosition> | undefined };
  });
  let first = 0;
  syntaxTokens(parsed.tree, lines[0].start, lines[lines.length - 1].end, (from, to, kind) => {
    while (first < lines.length && lines[first].end <= from) first++;
    for (let i = first; i < lines.length && lines[i].start < to; i++) {
      const line = lines[i];
      if (line.end === line.start || line.end - line.start > MAX_LINE) continue;
      line.position ??= textPosition(line.code);
      const start = line.position(Math.max(from, line.start) - line.start);
      const end = line.position(Math.min(to, line.end) - line.start);
      if (start && end) ranges.push([kind, new StaticRange({
        startContainer: start.node, startOffset: start.offset, endContainer: end.node, endOffset: end.offset
      })]);
    }
  });
  return ranges;
}

function highlightFor(kind: SyntaxKind) {
  const name = `syntax-${kind}`;
  let highlight = CSS.highlights.get(name);
  if (!highlight) CSS.highlights.set(name, highlight = new Highlight());
  return highlight;
}

// Colors for one patch. Mounted lines are colored without touching their DOM,
// so focus, selection, copying and screen readers see the same text. The diff
// is already readable before this runs, and stays plain if anything fails.
export function createDiffSyntax(patch: ParsedPatch, file: string, readBlob?: ReadBlob) {
  const controller = new AbortController();
  const { signal } = controller;
  const { hunks } = patch;
  const supported = file && typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && CSS.highlights;
  let sources: Promise<Sources | undefined> | undefined;
  const trees = new Map<Source | PatchHunk, Partial<Record<DiffSide, Promise<Parsed>>>>();

  // A single hunk from the first line already shows everything above it.
  const complete = hunks.length === 1 && /^@@ -(?:0,0|1(?:,[1-9]\d*)?) /.test(hunks[0].header);

  async function readSources() {
    const id = /^index ([0-9a-f]+)\.\./m.exec(patch.header.join('\n'))?.[1];
    if (!readBlob || !id || /^0+$/.test(id) || complete) return;
    try {
      const old = await readBlob(id, signal);
      return old === null ? undefined : fileSources(old, hunks);
    } catch (error) {
      if (signal.aborted) throw error;
      // The hunk on its own is still worth coloring.
    }
  }

  async function parse({ text, starts }: Source, whole: boolean): Promise<Parsed> {
    if (text.length > MAX_SIDE) return;
    const { loadParser, parseSyntax } = await loadSyntax();
    const parser = await loadParser(file, whole);
    signal.throwIfAborted();
    return parser && { tree: await parseSyntax(text, parser, signal), starts };
  }

  // Blocks share trees. A side that is not on screen is never parsed.
  async function parsedSide(hunk: PatchHunk, side: DiffSide) {
    const { loadParser } = await loadSyntax();
    if (!await loadParser(file)) return;
    const whole = await (sources ??= readSources());
    const key = whole?.before ?? hunk;
    let sides = trees.get(key);
    if (!sides) trees.set(key, sides = {});
    return sides[side] ??= parse(whole?.[side] ?? hunkSource(hunk, side), complete || !!whole);
  }

  function highlight(node: HTMLElement, codes: DiffCode[], hunk: PatchHunk) {
    if (!supported) return;
    let shown: [SyntaxKind, StaticRange][] = [];
    let request = 0;

    function clear() {
      request++;
      for (const [kind, range] of shown) highlightFor(kind).delete(range);
      shown = [];
    }
    async function show() {
      clear();
      const current = request;
      try {
        const sides = await Promise.all((['before', 'after'] as const).map(async side => {
          const lines = codes.filter(code => code.side === side);
          return lines.length ? syntaxRanges(lines, await parsedSide(hunk, side)) : [];
        }));
        if (current !== request) return;
        shown = sides.flat();
        for (const [kind, range] of shown) highlightFor(kind).add(range);
      } catch (error) {
        // Color is optional. Never replace a readable diff with an error.
        if (!signal.aborted) console.warn('Syntax highlighting unavailable', error);
      }
    }

    if (typeof IntersectionObserver === 'undefined') {
      void show();
      return clear;
    }
    // Large diffs mount every line. Only hold ranges for blocks near the reader.
    const observer = new IntersectionObserver(entries => {
      if (entries[entries.length - 1].isIntersecting) void show();
      else clear();
    }, { root: node.closest('.patch-viewport'), rootMargin: '800px 0px' });
    observer.observe(node);
    return () => { observer.disconnect(); clear(); };
  }

  return { highlight, dispose: () => controller.abort() };
}
