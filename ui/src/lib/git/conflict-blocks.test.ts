import { expect, it } from 'vitest';
import { parseConflictBlocks, resolveConflictBlock } from './conflict-blocks';

it('resolves blocks without changing CRLF line endings', () => {
  const text = 'before\r\n<<<<<<< ours\r\na\r\n=======\r\nb\r\n>>>>>>> theirs\r\nafter\r\n';
  const [block] = parseConflictBlocks(text);
  expect(block.ours).toBe('a\r\n');
  expect(resolveConflictBlock(text, block, 'theirs')).toBe('before\r\nb\r\nafter\r\n');
});

it('supports three-way markers', () => {
  const text = '<<<<<<< ours\nours\n||||||| base\nbase\n=======\ntheirs\n>>>>>>> theirs\n';
  const [block] = parseConflictBlocks(text);
  expect(block.base).toBe('base\n');
  expect(resolveConflictBlock(text, block, 'both')).toBe('ours\ntheirs\n');
});
