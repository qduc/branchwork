export interface PatchLine {
  kind: 'context' | 'add' | 'del' | 'meta' | 'void';
  text: string;
  oldLine?: number;
  newLine?: number;
  raw: string;
  offset: number;
  bodyIndex?: number;
}
export interface PatchRow { before: PatchLine; after: PatchLine }
export interface PatchHunk { header: string; index: number; offset: number; rows: PatchRow[]; unified: PatchLine[] }
export interface ParsedPatch { header: string[]; hunks: PatchHunk[]; raw: string }
export interface PatchPage { offset: number; text: string; hunks: number }

const voidLine = (offset: number): PatchLine => ({ kind: 'void', text: '', raw: '', offset });
const pairDeleted = (deleted: PatchLine[], added: PatchLine[], rows: PatchRow[], offset: number) => {
  const count = Math.max(deleted.length, added.length);
  for (let i = 0; i < count; i++) rows.push({ before: deleted[i] ?? voidLine(offset), after: added[i] ?? voidLine(offset) });
  deleted.length = 0;
  added.length = 0;
};

export function rawPatchRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let start = 0;
  let index = 0;
  while (index < text.length) {
    if (index === start && text.startsWith('@@ ', index)) { /* hunk markers remain with following content */ }
    if (text[index] === '\n') {
      ranges.push([start, index + 1]);
      start = index + 1;
    }
    index++;
  }
  if (start < text.length) ranges.push([start, text.length]);
  return ranges;
}

export function parsePatch(text: string): ParsedPatch {
  const ranges = rawPatchRanges(text);
  const header: string[] = [];
  const hunks: PatchHunk[] = [];
  let hunk: PatchHunk | undefined;
  let oldLine = 0;
  let newLine = 0;
  let bodyIndex = 0;
  let deleted: PatchLine[] = [];
  let added: PatchLine[] = [];
  for (const [start, end] of ranges) {
    const raw = text.slice(start, end);
    const line = raw.endsWith('\n') ? raw.slice(0, -1) : raw;
    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunkMatch) {
      if (hunk) { pairDeleted(deleted, added, hunk.rows, start); hunks.push(hunk); }
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      bodyIndex = 0;
      hunk = { header: line, index: hunks.length, offset: start, rows: [], unified: [] };
      continue;
    }
    if (!hunk) { header.push(line); continue; }
    const index = bodyIndex++;
    const prefix = line[0];
    if (prefix === '-' || prefix === '+' || prefix === ' ' || prefix === '\\') {
      const common = { text: line.slice(1), raw, offset: start, bodyIndex: index };
      let parsed: PatchLine;
      if (prefix === '-') parsed = { ...common, kind: 'del', oldLine: oldLine++ };
      else if (prefix === '+') parsed = { ...common, kind: 'add', newLine: newLine++ };
      else if (prefix === ' ') parsed = { ...common, kind: 'context', oldLine: oldLine++, newLine: newLine++ };
      else parsed = { ...common, kind: 'meta', text: line };
      hunk.unified.push(parsed);
      if (parsed.kind === 'del') deleted.push(parsed);
      else if (parsed.kind === 'add') added.push(parsed);
      else {
        pairDeleted(deleted, added, hunk.rows, start);
        hunk.rows.push({ before: parsed, after: parsed });
      }
    }
  }
  if (hunk) { pairDeleted(deleted, added, hunk.rows, text.length); hunks.push(hunk); }
  return { header, hunks, raw: text };
}

export function planPatchPages(text: string, maxLines = 300, maxBytes = 64 * 1024): PatchPage[] {
  const ranges = rawPatchRanges(text);
  const pages: PatchPage[] = [];
  let offset = 0;
  let lines = 0;
  let bytes = 0;
  let hunks = 0;
  let inHunk = false;
  let pageStart = 0;
  let pageHunks = 0;
  for (const [start, end] of ranges) {
    const line = text.slice(start, end);
    const beginsHunk = line.startsWith('@@ ');
    if (beginsHunk) { hunks++; inHunk = true; }
    if (offset > pageStart && (lines >= maxLines || bytes + line.length > maxBytes) && (!inHunk || beginsHunk)) {
      pages.push({ offset: pageStart, text: text.slice(pageStart, offset), hunks: pageHunks });
      pageStart = offset;
      lines = 0;
      bytes = 0;
      pageHunks = beginsHunk ? 1 : 0;
    } else if (beginsHunk) pageHunks++;
    lines++;
    bytes += line.length;
    offset = end;
  }
  if (offset > pageStart) pages.push({ offset: pageStart, text: text.slice(pageStart, offset), hunks: pageHunks });
  return pages.length ? pages : [{ offset: 0, text, hunks }];
}
