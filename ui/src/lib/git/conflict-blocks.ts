import type { ConflictBlock } from '../types/git';

export function parseConflictBlocks(text: string): ConflictBlock[] {
  const blocks: ConflictBlock[] = [];
  const matcher = /^(<<<<<<<[^\r\n]*(?:\r?\n))([\s\S]*?)(?:(^\|\|\|\|\|\|\|[^\r\n]*(?:\r?\n))([\s\S]*?))?^(=======[^\r\n]*(?:\r?\n))([\s\S]*?)^(>>>>>>>[^\r\n]*(?:\r?\n|$))/gm;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text))) {
    blocks.push({
      start: match.index,
      end: matcher.lastIndex,
      ours: match[2],
      base: match[4],
      theirs: match[6],
      marker: match[1].trim()
    });
  }
  return blocks;
}

export function resolveConflictBlock(text: string, block: ConflictBlock, choice: 'ours' | 'theirs' | 'both' | 'base'): string {
  const replacement = choice === 'ours' ? block.ours : choice === 'theirs' ? block.theirs :
    choice === 'base' ? block.base ?? '' : block.ours + block.theirs;
  return applyTextEdit(text, block.start, block.end, replacement);
}

export function applyTextEdit(text: string, start: number, end: number, replacement: string): string {
  return text.slice(0, start) + replacement + text.slice(end);
}
