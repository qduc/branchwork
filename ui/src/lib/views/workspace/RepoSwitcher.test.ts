import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { workspaceStore } from '../../stores/workspace.svelte';
import RepoSwitcherModal from '../../modals/RepoSwitcherModal.svelte';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('confirms the keyboard choice, skips unavailable paths, and never substitutes a branch match for a missing repository', async () => {
  const repos = [
    { id: 'one', name: 'First', path: '/first', branch: 'fix/atlas' },
    { id: 'two', name: 'Atlas', path: '/atlas', error: 'Folder missing' },
    { id: 'three', name: 'Last', path: '/last', branch: 'work' },
  ];
  vi.stubGlobal('fetch', async (path: string) => Response.json(
    repos.find(repo => path.includes('summary=' + repo.id)) ?? { repos, canAdd: true },
  ));
  await workspaceStore.load();
  const oncheckout = vi.fn();
  render(RepoSwitcherModal, { open: true, oncheckout });
  const search = screen.getByRole('combobox', { name: 'Search saved repositories' });
  await fireEvent.input(search, { target: { value: ' atlas ' } });
  await fireEvent.keyDown(search, { key: 'Enter' });
  expect(oncheckout).not.toHaveBeenCalled();
  await fireEvent.input(search, { target: { value: '' } });
  await fireEvent.keyDown(search, { key: 'ArrowDown' });
  await fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('Last');
  await fireEvent.keyDown(search, { key: 'Enter' });
  expect(oncheckout).toHaveBeenCalledExactlyOnceWith('three');
});
