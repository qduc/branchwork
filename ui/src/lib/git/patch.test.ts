import { describe, expect, it } from 'vitest';
import { parsePatch, planPatchPages, rawPatchRanges } from './patch';

const patch = `diff --git a/a b/a
--- a/a
+++ b/a
@@ -1,2 +1,3 @@
 old
-gone
+new 😀
+extra
 tail
`;

describe('patch parser', () => {
  it('pairs deletion and addition rows and preserves line numbers', () => {
    const parsed = parsePatch(patch);
    expect(parsed.hunks[0].rows[1]).toMatchObject({ before: { kind: 'del', oldLine: 2 }, after: { kind: 'add', newLine: 2 } });
    expect(parsed.hunks[0].unified[2].text).toBe('new 😀');
  });
  it('uses hunk body indices in both layouts and restarts them at the next hunk', () => {
    const next = '@@ -9 +10 @@\n-old\n+new\n\\ No newline at end of file\n';
    const parsed = parsePatch(patch + next);
    expect(parsed.hunks[0].rows[1]).toMatchObject({ before: { bodyIndex: 1 }, after: { bodyIndex: 2 } });
    expect(parsed.hunks[0].unified[3]).toMatchObject({ text: 'extra', bodyIndex: 3 });
    expect(parsed.hunks[1].unified).toMatchObject([
      { kind: 'del', bodyIndex: 0 },
      { kind: 'add', bodyIndex: 1 },
      { kind: 'meta', bodyIndex: 2, text: '\\ No newline at end of file' }
    ]);
  });
  it('keeps UTF-16 raw offsets stable', () => {
    const ranges = rawPatchRanges(patch);
    const emojiLine = ranges.find(([start, end]) => patch.slice(start, end).includes('😀'));
    expect(emojiLine).toBeDefined();
    expect(patch.slice(...emojiLine!)).toContain('new 😀');
  });
  it('pages at both line and byte limits', () => {
    const pages = planPatchPages(Array.from({ length: 10 }, () => '@@ -1 +1 @@\nx\n').join(''), 3, 30);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.map(page => page.text).join('')).toBe(Array.from({ length: 10 }, () => '@@ -1 +1 @@\nx\n').join(''));
  });
});
