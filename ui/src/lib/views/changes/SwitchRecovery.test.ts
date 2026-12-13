import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../../../App.svelte';
import { checkoutStore } from '../../stores/checkout.svelte';
import { preferences } from '../../stores/preferences.svelte';
import { router } from '../../stores/router.svelte';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function blockedSwitch(id: string) {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  let branch = 'main';
  let dirty = true;
  let tip = 'abcdef123';
  const writes: URLSearchParams[] = [];
  const previews = vi.fn(() => Response.json({ files: [] }));
  let finishReload!: () => void;
  const pendingReload = new Promise<void>(resolve => { finishReload = resolve; });
  const reload = vi.fn(() => pendingReload);
  const stash = { id: 'saved', slot: 'stash@{0}', title: 'On main: interrupted' };
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const url = new URL(path, window.location.href);
    const params = url.searchParams;
    const op = params.get('op');
    const write = init?.method === 'POST';
    if (write && op) writes.push(params);
    switch (url.pathname.split('/').at(-1)) {
      case 'workspace': return Response.json({ repos: [] });
      case 'status': return Response.json({
        repo: 'Project', branch, currentRef: 'refs/heads/' + branch, head: branch === 'main' ? 'base' : tip,
        tree: 'tree', changedCount: dirty ? 2 : 0, stagedCount: dirty ? 1 : 0,
        unstaged: dirty ? ['two.txt'] : [], staged: dirty ? ['two.txt'] : [], untracked: dirty ? ['note'] : [],
      });
      case 'action':
        if (op === 'switch') {
          if (dirty) return new Response('Local changes would be overwritten', { status: 409 });
          branch = params.get('ref')!.slice('refs/heads/'.length);
        }
        return Response.json({ branches: ['main', 'repair'].map(name => ({
          name, branch: name, ref: 'refs/heads/' + name, kind: 'local', oid: name === 'main' ? 'base' : tip,
        })) });
      case 'branches': return Response.json(['main', 'repair']);
      case 'history': return Response.json({ rows: [] });
      case 'patch': return Response.json({ text: '', token: 'snapshot' });
      case 'stashes':
        if (op === 'show') return previews();
        if (!op && writes.at(-1)?.get('op') === 'apply') {
          await reload();
        }
        if (!op) return Response.json([stash]);
        if (write) { dirty = op === 'apply'; return Response.json({ ok: true }); }
        return Response.json({ branch, token: params.has('includeUntracked') ? 'all' : 'tracked', files: ['two.txt'] });
      default: return Response.json(null);
    }
  });
  preferences.setDraft(id, 'Original draft');
  preferences.rememberCheckout(id, { draftCursor: [3, 5] });
  router.checkout(id, 'changes');
  render(App);
  await waitFor(() => expect(checkoutStore.status?.branch).toBe('main'));
  await fireEvent.click(document.getElementById('current')!);
  await fireEvent.click(await screen.findByText('repair'));
  const review = await screen.findByRole('button', { name: 'Review Local Changes' });
  expect(document.activeElement).toBe(review);
  await fireEvent.click(review);
  const save = await screen.findByRole('button', { name: 'Stash changes…' });
  expect(document.activeElement).toBe(save);
  return { save, writes, previews, reload, finishReload, move: () => { tip = '987654321'; } };
}

it('reviews an inclusive stash before retrying, then restores the branch draft and file focus on return', async () => {
  const { save, writes, previews, reload, finishReload } = await blockedSwitch('task-switch');
  await fireEvent.click(save);
  expect(await screen.findByText('Untracked files will stay in this checkout.')).toBeTruthy();
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Include untracked files' }));
  await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  expect(screen.queryByRole('dialog', { name: 'Switch repository' })).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Include untracked files' }).checked).toBe(true);
  await fireEvent.click(await screen.findByRole('button', { name: 'Save stash' }));
  const retry = screen.getByRole('button', { name: 'Retry switch' });
  await waitFor(() => expect(document.activeElement).toBe(retry));
  expect(writes.map(write => write.get('op'))).toEqual(['switch', 'save']);
  expect(writes[1].get('token')).toBe('all');
  await fireEvent.click(retry);
  await waitFor(() => expect(checkoutStore.status?.branch).toBe('repair'));
  expect(Object.fromEntries(writes[2])).toMatchObject({ ref: 'refs/heads/repair', oid: 'abcdef123', currentRef: 'refs/heads/main', head: 'base' });
  const draft = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Commit message' });
  expect(draft().value).toBe('');
  await fireEvent.input(draft(), { target: { value: 'Separate draft' } });
  await fireEvent.keyDown(window, { altKey: true, code: 'KeyP', key: 'p' });
  await waitFor(() => expect(draft().value).toBe('Original draft'));
  expect([draft().selectionStart, draft().selectionEnd]).toEqual([3, 5]);
  const stashes = screen.getByRole('button', { name: 'Review stashes…' });
  stashes.focus();
  await fireEvent.click(stashes);
  const apply = await screen.findByRole<HTMLButtonElement>('button', { name: 'Apply and keep…' });
  await waitFor(() => expect(apply.disabled).toBe(false));
  await fireEvent.click(apply);
  const dialog = await screen.findByRole('dialog', { name: 'Apply and keep stash' });
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Apply and keep stash' });
  await waitFor(() => expect(confirm.disabled).toBe(false));
  await fireEvent.click(confirm);
  await waitFor(() => expect(checkoutStore.status?.changedCount).toBe(2));
  // Leave while the tab is still refreshing its list after Apply.
  await waitFor(() => expect(reload).toHaveBeenCalled());
  await fireEvent.click(screen.getByRole('button', { name: 'Close editor' }));
  finishReload();
  await screen.findByText('Apply and keep stash completed.');
  expect(previews).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(document.activeElement?.getAttribute('aria-current')).toBe('true'));
  expect(document.activeElement?.textContent).toContain('two.txt');
});

it('requires a new destination choice if the remembered branch moves, and can dismiss without switching', async () => {
  const { move, writes } = await blockedSwitch('moved-destination');
  move();
  await checkoutStore.refresh();
  expect(screen.queryByRole('button', { name: 'Retry switch' })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Review branches…' }));
  expect(await screen.findByText('9876543')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Dismiss pending switch' }));
  expect(checkoutStore.blockedSwitch).toBeUndefined();
  expect(writes).toHaveLength(1);
});
