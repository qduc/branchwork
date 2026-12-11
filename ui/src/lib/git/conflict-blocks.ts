import type { ConflictBlock } from '../types/git';

export function parseConflictBlocks(text: string, markerSize = 7): ConflictBlock[] | null {
  if (!Number.isSafeInteger(markerSize) || markerSize < 1) return null;
  const blocks: ConflictBlock[] = [];
  let phase: 'outside' | 'ours' | 'base' | 'theirs' = 'outside';
  let start = 0;
  let sideStart = 0;
  let ours = '';
  let base: string | undefined;
  let marker = '';

  for (const match of text.matchAll(/[^\n]*(?:\n|$)/g)) {
    const offset = match.index;
    const end = offset + match[0].length;
    const line = match[0].replace(/\r?\n$/, '');
    const token = /^(<+|\|+|=+|>+)(?: (.*))?$/.exec(line);
    if (!token || (token[1][0] === '=' && token[2] !== undefined)) continue;
    const run = token[1];
    if (run.length !== markerSize) {
      if (run.length >= 7) return null;
      continue;
    }
    const kind = run[0];
    if (kind === '<' && phase === 'outside') {
      start = offset;
      sideStart = end;
      marker = line;
      base = undefined;
      phase = 'ours';
    } else if (kind === '|' && phase === 'ours') {
      ours = text.slice(sideStart, offset);
      sideStart = end;
      phase = 'base';
    } else if (kind === '=' && (phase === 'ours' || phase === 'base')) {
      if (phase === 'ours') ours = text.slice(sideStart, offset);
      else base = text.slice(sideStart, offset);
      sideStart = end;
      phase = 'theirs';
    } else if (kind === '>' && phase === 'theirs') {
      blocks.push({ start, end, ours, base, theirs: text.slice(sideStart, offset), marker });
      phase = 'outside';
    } else {
      return null;
    }
  }
  return phase === 'outside' ? blocks : null;
}

export function resolveConflictBlock(text: string, block: ConflictBlock, choice: 'ours' | 'theirs' | 'both' | 'base'): string {
  const replacement = choice === 'ours' ? block.ours : choice === 'theirs' ? block.theirs :
    choice === 'base' ? block.base ?? '' : block.ours + block.theirs;
  return applyTextEdit(text, block.start, block.end, replacement);
}

export function applyTextEdit(text: string, start: number, end: number, replacement: string): string {
  return text.slice(0, start) + replacement + text.slice(end);
}

export function applyTextareaEdit(draft: string, edited: string): string {
  if (!draft.includes('\r')) return edited;
  const previous = draft.replace(/\r\n?/g, '\n');
  let start = 0;
  while (start < previous.length && start < edited.length && previous[start] === edited[start]) start++;
  let beforeEnd = previous.length;
  let afterEnd = edited.length;
  while (beforeEnd > start && afterEnd > start && previous[beforeEnd - 1] === edited[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  function rawOffset(offset: number) {
    for (const match of draft.matchAll(/\r\n/g)) {
      if (match.index >= offset) break;
      offset++;
    }
    return offset;
  }
  const rawStart = rawOffset(start);
  const rawEnd = rawOffset(beforeEnd);
  const lineEndings = draft.slice(rawStart, rawEnd).match(/\r\n|[\r\n]/g) ?? [];
  const newline = draft.slice(rawEnd).match(/\r\n|[\r\n]/)?.[0]
    ?? draft.slice(0, rawStart).match(/\r\n|[\r\n]/g)?.at(-1)
    ?? '\n';
  let index = 0;
  const replacement = edited.slice(start, afterEnd).replace(/\n/g, () => lineEndings[index++] ?? newline);
  return applyTextEdit(draft, rawStart, rawEnd, replacement);
}
