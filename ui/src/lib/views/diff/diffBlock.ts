import type { PatchHunk, PatchLine } from '../../git/patch';
import { lineWordRanges } from '../../git/wordDiff';
import type { DiffCode, DiffSide as Side } from './diffSyntax';

// Word-level highlights replace text nodes inside <code>. The concatenated
// text stays identical, so copying, searching and aria labels are untouched.
function appendText(element: HTMLElement, text: string, ranges: Array<[number, number]> | undefined) {
  if (!ranges) {
    element.textContent = text;
    return;
  }
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) element.append(text.slice(cursor, start));
    const span = document.createElement('span');
    span.className = 'word-change';
    span.textContent = text.slice(start, end);
    element.append(span);
    cursor = end;
  }
  if (cursor < text.length) element.append(text.slice(cursor));
}

interface Block {
  hunk: PatchHunk;
  start: number;
  end: number;
  split: boolean;
  changes: Map<number, number>;
  selectable: boolean;
  inspect: boolean;
  inspectBefore: boolean;
}

// Line text and coordinates are immutable for this slice. Keep native buttons
// and text nodes for keyboard access and selection, without a reactive subtree
// per gutter, marker and line. Never parse patch content as markup.
export function createDiffBlock(node: HTMLElement, block: Block) {
  const { hunk, split, start, end, changes, selectable, inspect, inspectBefore } = block;
  const lines: (DiffCode & { element: HTMLElement })[] = [];
  const buttons: { element: HTMLButtonElement; index: number }[] = [];
  const numbers: { element: HTMLButtonElement; side: Side; number: number }[] = [];
  const rows: { element: HTMLElement; line: PatchLine; change?: number }[] = [];
  const fragment = document.createDocumentFragment();

  function gutter(side: Side, number?: number) {
    if (number !== undefined && inspect && (side === 'after' || inspectBefore)) {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'line-number review-line';
      element.dataset.reviewSide = side;
      element.ariaLabel = `${side === 'before' ? 'Before' : 'After'} line ${number}`;
      element.textContent = String(number);
      numbers.push({ element, side, number });
      return element;
    }
    const span = document.createElement('span');
    span.className = 'line-number';
    // Keep the gutter and the first word distinct in a line button's text.
    // The gutter is excluded from selection, so copied code stays verbatim.
    span.textContent = number === undefined ? '' : `${number} `;
    return span;
  }

  function cell(line: PatchLine, layout: Side | 'unified', highlight?: Array<[number, number]>) {
    let element: HTMLElement;
    if (selectable && line.bodyIndex !== undefined && (line.kind === 'add' || line.kind === 'del')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.ariaLabel = `${line.kind === 'add' ? 'Added line' : 'Removed line'} ${line.newLine ?? line.oldLine}${line.text ? `, ${line.text}` : ''}`;
      button.dataset.index = String(line.bodyIndex);
      buttons.push({ element: button, index: line.bodyIndex });
      element = button;
    } else element = document.createElement('div');
    element.className = 'diff-code ' + line.kind;
    if (line.kind === 'void') return element;
    if (layout !== 'after') element.append(gutter('before', line.oldLine));
    if (layout !== 'before') element.append(gutter('after', line.newLine));
    if (layout === 'unified') {
      const marker = document.createElement('span');
      marker.className = 'line-marker';
      marker.textContent = line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' ';
      element.append(marker);
    }
    const code = document.createElement('code');
    // Native selection skips empty flex rows. A break preserves blank lines
    // when copying without inserting placeholder text into the patch.
    if (line.text) appendText(code, line.text, highlight);
    else code.append(document.createElement('br'));
    element.append(code);
    lines.push({ element, code, line, side: layout === 'before' || line.kind === 'del' ? 'before' : 'after' });
    return element;
  }

  for (let i = start; i < end; i++) {
    let element: HTMLElement;
    let line: PatchLine;
    if (split) {
      const { before, after } = hunk.rows[i];
      element = document.createElement('div');
      element.className = 'diff-pair';
      element.append(cell(before, 'before', lineWordRanges(hunk, before)), cell(after, 'after', lineWordRanges(hunk, after)));
      line = before.kind === 'del' ? before : after;
    } else {
      line = hunk.unified[i];
      element = cell(line, 'unified', lineWordRanges(hunk, line));
    }
    const change = line.kind === 'add' || line.kind === 'del' ? changes.get(line.offset) : undefined;
    if (change !== undefined) element.dataset.change = String(change);
    rows.push({ element, line, change });
    fragment.append(element);
  }
  node.replaceChildren(fragment);
  return { rows, lines, buttons, numbers };
}
