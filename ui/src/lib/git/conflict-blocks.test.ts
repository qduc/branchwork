import { expect, it } from 'vitest';
import { applyTextareaEdit, parseConflictBlocks, resolveConflictBlock } from './conflict-blocks';

it('resolves blocks without changing CRLF line endings', () => {
  const text = 'before\r\n<<<<<<< ours\r\na\r\n=======\r\nb\r\n>>>>>>> theirs\r\nafter\r\n';
  const [block] = parseConflictBlocks(text) ?? [];
  expect(block.ours).toBe('a\r\n');
  expect(resolveConflictBlock(text, block, 'theirs')).toBe('before\r\nb\r\nafter\r\n');
});

it('supports three-way markers', () => {
  const text = '<<<<<<< ours\nours\n||||||| base\nbase\n=======\ntheirs\n>>>>>>> theirs\n';
  const [block] = parseConflictBlocks(text) ?? [];
  expect(block.base).toBe('base\n');
  expect(resolveConflictBlock(text, block, 'both')).toBe('ours\ntheirs\n');
});

it('uses the conflict marker width from Git and detects unmatched markers', () => {
  const text = '<<<<<<<<< ours\nfirst\n=========\nsecond\n>>>>>>>>> theirs\n';
  const [block] = parseConflictBlocks(text, 9) ?? [];
  expect(resolveConflictBlock(text, block, 'ours')).toBe('first\n');
  expect(parseConflictBlocks(text, 7)).toBeNull();
  expect(parseConflictBlocks('<<<<<<<<< ours\nfirst\n', 9)).toBeNull();
});

it('keeps existing CRLF endings when typing into a textarea', () => {
  expect(applyTextareaEdit('first\r\nlast\r\n', 'first\ninserted\nlast\n')).toBe('first\r\ninserted\r\nlast\r\n');
});
