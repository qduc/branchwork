import { expect, it } from 'vitest';
import { wordRanges, type CharRange } from './wordDiff';

const words = (text: string, ranges: CharRange[]) => ranges.map(([start, end]) => text.slice(start, end));

it('highlights only the words that differ between a paired change', () => {
  const before = 'return value;';
  const after = 'return result;';
  const result = wordRanges(before, after)!;
  expect(words(before, result.before)).toEqual(['value']);
  expect(words(after, result.after)).toEqual(['result']);
});

it('keeps each changed word separate across punctuation and operators', () => {
  const before = 'let x = foo(1);';
  const after = 'let y = bar(2);';
  const result = wordRanges(before, after)!;
  expect(words(before, result.before)).toEqual(['x', 'foo', '1']);
  expect(words(after, result.after)).toEqual(['y', 'bar', '2']);
});

it('returns null for identical lines or lines without a shared anchor', () => {
  expect(wordRanges('same text', 'same text')).toBeNull();
  expect(wordRanges('', 'added')).toBeNull();
  expect(wordRanges('abc', 'xyz')).toBeNull();
});

it('treats whitespace as an anchor so whitespace-only edits stay unhighlighted', () => {
  const result = wordRanges('has  spaces', 'has spaces')!;
  expect(result.before).toEqual([]);
  expect(result.after).toEqual([]);
});

it('skips lines too large or token-dense to align cheaply', () => {
  expect(wordRanges('a'.repeat(1501), 'b'.repeat(1501))).toBeNull();
  const dense = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
  expect(wordRanges(dense, dense.replace('word299', 'other'))).toBeNull();
});

it('aligns insertions and deletions of whole words without overlapping ranges', () => {
  const before = 'one two three';
  const after = 'one two two and three';
  const result = wordRanges(before, after)!;
  expect(words(before, result.before)).toEqual([]);
  expect(words(after, result.after)).toEqual(['two and']);
  for (const [start, end] of result.after) expect(end).toBeLessThanOrEqual(after.length);
});