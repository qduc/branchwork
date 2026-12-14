import type { PatchHunk, PatchLine } from './patch';

export type CharRange = [start: number, end: number];

// Guard the quadratic alignment so one pathological line cannot stall a hunk.
const MAX_LINE = 1500;
const MAX_TOKENS = 250;

interface Token { text: string; start: number }

// Words, whitespace runs and single punctuation marks. Splitting punctuation
// keeps a highlight on the changed word instead of the whole expression.
// Unicode mode keeps astral code points (e.g. emoji) and non-ASCII words intact.
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu)) {
    tokens.push({ text: match[0], start: match.index });
  }
  return tokens;
}

// Whitespace is an anchor, not a change: the line background already marks the
// edit, and whitespace-only differences stay visible through git's own output.
const equal = (a: Token, b: Token) => a.text === b.text || (/\s/.test(a.text) && /\s/.test(b.text));

function ranges(text: string, tokens: Token[], changed: Uint8Array): CharRange[] {
  const out: CharRange[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!changed[i]) continue;
    const start = tokens[i].start;
    const end = start + tokens[i].text.length;
    const last = out[out.length - 1];
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  // Alignment can leave whitespace at a range edge. Keep the highlight on words.
  return out.flatMap(([start, end]) => {
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    return start < end ? [[start, end] as CharRange] : [];
  });
}

export interface WordRanges { before: CharRange[]; after: CharRange[] }

// Character ranges of the words that differ between two lines, or null when
// the lines share no anchor, are identical or are too large to align cheaply.
export function wordRanges(before: string, after: string): WordRanges | null {
  if (!before || !after || before === after) return null;
  if (before.length > MAX_LINE || after.length > MAX_LINE) return null;
  const a = tokenize(before);
  const b = tokenize(after);
  if (!a.length || !b.length || a.length > MAX_TOKENS || b.length > MAX_TOKENS) return null;

  const width = b.length + 1;
  const dp = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i * width + j] = equal(a[i], b[j])
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }
  if (dp[0] === 0) return null;

  const changedA = new Uint8Array(a.length);
  const changedB = new Uint8Array(b.length);
  let sharedContent = false;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (equal(a[i], b[j])) {
      if (!/\s/.test(a[i].text)) sharedContent = true;
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) changedA[i++] = 1;
    else changedB[j++] = 1;
  }
  if (!sharedContent) return null;
  while (i < a.length) changedA[i++] = 1;
  while (j < b.length) changedB[j++] = 1;
  return { before: ranges(before, a, changedA), after: ranges(after, b, changedB) };
}

// Pair the k-th removed line of a change region with the k-th added line and
// collect word-level highlights per line offset. Unified and split rendering
// share the map: split rows already pair the same lines by position.
const cache = new WeakMap<PatchHunk, Map<number, CharRange[]>>();

function regionHighlights(hunk: PatchHunk): Map<number, CharRange[]> {
  const cached = cache.get(hunk);
  if (cached) return cached;
  const map = new Map<number, CharRange[]>();
  let deleted: PatchLine[] = [];
  let added: PatchLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.min(deleted.length, added.length); i++) {
      const ranges = wordRanges(deleted[i].text, added[i].text);
      if (!ranges) continue;
      if (ranges.before.length) map.set(deleted[i].offset, ranges.before);
      if (ranges.after.length) map.set(added[i].offset, ranges.after);
    }
    deleted = [];
    added = [];
  };
  for (const line of hunk.unified) {
    if (line.kind === 'del') deleted.push(line);
    else if (line.kind === 'add') added.push(line);
    else if (deleted.length || added.length) flush();
  }
  flush();
  cache.set(hunk, map);
  return map;
}

export function lineWordRanges(hunk: PatchHunk, line: PatchLine): CharRange[] | undefined {
  if (line.kind !== 'add' && line.kind !== 'del') return undefined;
  const ranges = regionHighlights(hunk).get(line.offset);
  return ranges?.length ? ranges : undefined;
}