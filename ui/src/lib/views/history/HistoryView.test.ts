import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutStore } from '../../stores/checkout.svelte';
import { preferences } from '../../stores/preferences.svelte';
import { router } from '../../stores/router.svelte';
import HistoryView from './HistoryView.svelte';

const commit = (id: string) => ({ id, parents: [], author: 'Author', subject: id, date: '2026-01-01', refs: '' });

function mockReads() {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const url = new URL(path, window.location.href);
    if (url.pathname.endsWith('/history')) {
      const otherCheckout = url.pathname.includes('/other-log/');
      if (url.searchParams.get('cursor') === 'second') {
        return Response.json({ rows: [commit('older'), commit('exact')], cursor: 'second' });
      }
      return Response.json({
        rows: otherCheckout ? [commit('other')] : [commit('newest'), commit('older')],
        nextCursor: otherCheckout ? null : 'second'
      });
    }
    if (url.pathname.endsWith('/files')) {
      return Response.json(url.searchParams.get('mode') === 'parents'
        ? { parents: [], subjects: {} }
        : { files: [{ path: 'src/one.ts' }, { path: 'src/two.ts' }], page: 0, pages: 1 });
    }
    if (url.pathname.endsWith('/branches')) return Response.json(['main', 'topic']);
    return Response.json({});
  }));
}

async function openLog(id: string) {
  router.checkout(id, 'history');
  checkoutStore.configure(id);
  return render(HistoryView, { onaction: vi.fn(), ondiff: vi.fn() });
}

const activeCommit = () => document.querySelector('.commit-row.selected')?.textContent;

afterEach(() => {
  cleanup();
  checkoutStore.dispose();
  preferences.drawerCollapsed = false;
  history.replaceState(null, '', '/');
  window.dispatchEvent(new PopStateEvent('popstate'));
  vi.unstubAllGlobals();
});

it('restores a checkout’s filtered page, exact commit, file, folder and scroll after switching away', async () => {
  mockReads();
  preferences.drawerCollapsed = true;
  const { unmount } = await openLog('remembered-log');
  const search = screen.getByRole('textbox', { name: 'Search history' }) as HTMLInputElement;
  await fireEvent.input(search, { target: { value: 'subject' } });
  await screen.findByRole('option', { name: 'topic' });
  await fireEvent.change(screen.getByRole('combobox', { name: 'Filter log by branch' }), { target: { value: 'topic' } });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(false));
  await fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await waitFor(() => expect(activeCommit()).toContain('older'));
  await fireEvent.click(screen.getByTitle('exact'));
  await waitFor(() => expect(activeCommit()).toContain('exact'));
  await fireEvent.click(screen.getByRole('button', { name: 'Filter by folder' }));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Folder path' }), { target: { value: 'src/' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await fireEvent.input(screen.getByRole('textbox', { name: 'Find changed files' }), { target: { value: '.ts' } });
  const selectedFile = await screen.findByRole('button', { name: /two\.ts/ });
  selectedFile.focus();
  const list = document.querySelector<HTMLElement>('.history-table-pane')!;
  list.scrollTop = 84;
  list.scrollLeft = 22;
  await fireEvent.scroll(list);
  unmount();

  const other = await openLog('other-log');
  await waitFor(() => expect(activeCommit()).toContain('other'));
  expect((screen.getByRole('textbox', { name: 'Search history' }) as HTMLInputElement).value).toBe('');
  other.unmount();

  await openLog('remembered-log');
  await waitFor(() => expect(activeCommit()).toContain('exact'));
  expect(screen.getByText(/Page 2/)).toBeTruthy();
  expect((screen.getByRole('textbox', { name: 'Search history' }) as HTMLInputElement).value).toBe('subject');
  expect((screen.getByRole('combobox', { name: 'Filter log by branch' }) as HTMLSelectElement).value).toBe('topic');
  expect((screen.getByRole('textbox', { name: 'Folder path' }) as HTMLInputElement).value).toBe('src');
  expect((screen.getByRole('textbox', { name: 'Find changed files' }) as HTMLInputElement).value).toBe('.ts');
  expect((await screen.findByRole('button', { name: /two\.ts/ })).getAttribute('aria-current')).toBe('true');
  const restored = document.querySelector<HTMLElement>('.history-table-pane')!;
  expect([restored.scrollTop, restored.scrollLeft]).toEqual([84, 22]);
});

it('traverses commit and file selections without recording the restored selection again', async () => {
  mockReads();
  preferences.drawerCollapsed = true;
  await openLog('traversed-log');
  await waitFor(() => expect(activeCommit()).toContain('newest'));
  await fireEvent.click(screen.getByTitle('older'));
  const first = await screen.findByRole('button', { name: /one\.ts/ });
  first.focus();
  screen.getByRole('button', { name: /two\.ts/ }).focus();
  router.back();
  await waitFor(() => expect(screen.getByRole('button', { name: /one\.ts/ }).getAttribute('aria-current')).toBe('true'));
  router.back();
  await waitFor(() => expect(screen.getByRole('button', { name: /one\.ts/ }).getAttribute('aria-current')).toBe('false'));
  router.back();
  await waitFor(() => expect(activeCommit()).toContain('newest'));
  router.forward();
  await waitFor(() => expect(activeCommit()).toContain('older'));
  router.forward();
  await waitFor(() => expect(screen.getByRole('button', { name: /one\.ts/ }).getAttribute('aria-current')).toBe('true'));
  router.forward();
  await waitFor(() => expect(screen.getByRole('button', { name: /two\.ts/ }).getAttribute('aria-current')).toBe('true'));
  expect(router.canForward).toBe(false);
});
