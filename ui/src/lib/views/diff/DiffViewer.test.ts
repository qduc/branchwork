import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it } from 'vitest';
import { preferences } from '../../stores/preferences.svelte';
import DiffViewer from './DiffViewer.svelte';

afterEach(() => {
  cleanup();
  preferences.setDiffLayout('auto');
});

it('navigates individual changes in one hunk and preserves the location across layouts', async () => {
  preferences.setDiffLayout('unified');
  const patch = 'diff --git a/file.txt b/file.txt\n@@ -1,4 +1,4 @@\n-old first\n+new first\n context\n-old second\n+new second\n end\n';
  const { container } = render(DiffViewer, { patch, file: 'file.txt' });
  const previous = screen.getByRole<HTMLButtonElement>('button', { name: 'Previous change' });
  const next = screen.getByRole<HTMLButtonElement>('button', { name: 'Next change' });
  const content = screen.getByRole('region', { name: 'Diff content' });

  expect(previous.disabled).toBe(true);
  expect(screen.getByText('2 changes')).toBeTruthy();
  await fireEvent.click(next);
  expect(document.activeElement).toBe(content);
  expect(container.querySelector('.unified-lines .current-change')?.textContent).toContain('old first');

  await fireEvent.keyDown(content, { key: 'F7' });
  expect(container.querySelector('.unified-lines .current-change')?.textContent).toContain('old second');
  expect(next.disabled).toBe(true);

  await fireEvent.click(screen.getByRole('button', { name: 'Side by side' }));
  expect(container.querySelector('.split .diff-pair.current-change')?.textContent).toContain('new second');

  await fireEvent.keyDown(content, { key: 'F7', shiftKey: true });
  expect(container.querySelector('.split .diff-pair.current-change')?.textContent).toContain('new first');
  expect(previous.disabled).toBe(true);
});

it('filters read-only views without changing the remaining line numbers or hiding metadata', async () => {
  const patch = '@@ -1,2 +1,2 @@\n preserved context\n-old text\n+new text\n' +
    '@@ -10 +12 @@\n-has  spaces\n+has spaces\n' +
    '@@ -20 +22 @@\n-keep  trailing marker\n+keep trailing marker\n\\ No newline at end of file\n';
  render(DiffViewer, { patch, readonly: true, oninspect: () => {} });
  await fireEvent.click(screen.getByRole('button', { name: 'Diff display options' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Collapse unchanged lines' }));
  expect(screen.queryByText('preserved context')).toBeNull();
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Hide whitespace-only changes' }));
  expect(screen.queryByText('has spaces')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'After line 22' }).length).toBeGreaterThan(0);
  expect(screen.getAllByText('new text').length).toBeGreaterThan(0);
  await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(screen.getAllByText('has spaces').length).toBeGreaterThan(0);
  await fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
  expect(screen.getAllByText('preserved context').length).toBeGreaterThan(0);
});

it('restores the same hunk after a refresh and clears the position if that hunk changed', async () => {
  const first = '@@ -1 +1 @@\n-before first\n+after first\n';
  const second = '@@ -9 +9 @@\n-before second\n+after second\n';
  const { container, rerender } = render(DiffViewer, { patch: first + second, file: 'local.ts', readingKey: 'checkout-a-local.ts-unstaged' });
  const viewport = screen.getByRole('region', { name: 'Diff content' });
  const rectangle = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
  viewport.getBoundingClientRect = () => rectangle(0, 100);
  const hunks = container.querySelectorAll<HTMLElement>('[data-hunk-index]');
  hunks[0].getBoundingClientRect = () => rectangle(-viewport.scrollTop, 100 - viewport.scrollTop);
  hunks[1].getBoundingClientRect = () => rectangle(100 - viewport.scrollTop, 170 - viewport.scrollTop);
  viewport.scrollTop = 112;
  await fireEvent.scroll(viewport);
  await rerender({ patch: first.replace('after first', 'fixed first') + second });
  expect(viewport.scrollTop).toBe(112);
  await rerender({ patch: first + second.replace('after second', 'different change at the same lines') });
  expect(viewport.scrollTop).toBe(0);
});
