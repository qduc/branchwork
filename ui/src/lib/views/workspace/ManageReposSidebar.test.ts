import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import * as transport from '../../api/transport';
import { workspaceStore } from '../../stores/workspace.svelte';
import ManageReposSidebar from './ManageReposSidebar.svelte';
import { cloneFolderName } from './destination';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openClone() {
  render(ManageReposSidebar, { onopen: vi.fn() });
  await fireEvent.click(screen.getByText('Clone a repository'));
  const source = screen.getByLabelText<HTMLInputElement>('Git URL or source path');
  const destination = screen.getByLabelText<HTMLInputElement>('New checkout path');
  const submit = screen.getByRole('button', { name: 'Clone repository' });
  await fireEvent.input(source, { target: { value: 'git@example.org:team/example.git' } });
  return { source, destination, submit };
}

it('directs correction to the validated field and never infers a cause from Git output', async () => {
  vi.spyOn(workspaceStore, 'action')
    .mockRejectedValueOnce(new Error('New checkout path: Choose a new folder.'))
    .mockRejectedValueOnce(new Error('Git URL or source path: Check the source path.'))
    .mockRejectedValueOnce(new Error('Could not clone repository:\nNew checkout path: failure'));
  const { source, destination, submit } = await openClone();
  await fireEvent.input(destination, { target: { value: '/existing' } });
  await fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(destination));
  expect(destination.getAttribute('aria-invalid')).toBe('true');
  await fireEvent.input(destination, { target: { value: '/new' } });
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(source));
  expect(source.value).toBe('git@example.org:team/example.git');
  expect(destination.value).toBe('/new');
  expect(source.selectionStart).toBe(source.value.length);
  expect(source.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
  await fireEvent.click(submit);
  await waitFor(() => expect(document.activeElement).toBe(submit));
  expect(source.getAttribute('aria-invalid')).toBe('false');
});

it('keeps a pending clone attached to its own form when another picker opens', async () => {
  vi.spyOn(transport, 'isNative').mockReturnValue(true);
  vi.spyOn(transport, 'chooseNativeDirectory').mockResolvedValue({ path: '/other', separator: '/' });
  let reject!: (error: Error) => void;
  vi.spyOn(workspaceStore, 'action').mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
  const { destination, submit } = await openClone();
  await fireEvent.input(destination, { target: { value: '/new' } });
  await fireEvent.click(submit);
  const browse = screen.getAllByRole('button', { name: 'Browse…' })[0];
  await fireEvent.click(browse);
  await waitFor(() => expect(document.activeElement).toBe(browse));
  reject(new Error('Git URL or source path: Check the path.'));
  expect((await screen.findByRole('alert')).closest('form')).toBe(destination.form);
  expect(document.activeElement).toBe(browse);
  expect(screen.getByLabelText<HTMLInputElement>('Checkout path').value).toBe('/other');
});

it('suggests only an editable leaf on parent selection and preserves a typed name', async () => {
  vi.spyOn(transport, 'isNative').mockReturnValue(true);
  vi.spyOn(transport, 'chooseNativeDirectory')
    .mockResolvedValueOnce({ path: '/projects', separator: '/' })
    .mockResolvedValueOnce({ path: '/another', separator: '/' });
  const action = vi.spyOn(workspaceStore, 'action');
  const { destination } = await openClone();
  const choose = screen.getByRole('button', { name: 'Choose parent…' });
  await fireEvent.click(choose);
  await waitFor(() => expect(destination.value).toBe('/projects/example'));
  expect(destination.value.slice(destination.selectionStart!, destination.selectionEnd!)).toBe('example');
  await fireEvent.input(destination, { target: { value: '/projects/custom' } });
  await fireEvent.click(choose);
  await waitFor(() => expect(destination.value).toBe('/another/custom'));
  expect(action).not.toHaveBeenCalled();
});

it('leaves ambiguous or unsafe source names out of the destination', () => {
  expect(cloneFolderName('/projects/my repo/', false)).toBe('my repo');
  expect(cloneFolderName('C:\\projects\\repo.git', true)).toBe('repo');
  expect(cloneFolderName('https://example.org/team/repo.git', true)).toBe('repo');
  for (const source of ['relative', 'https://host', 'git@host:', 'https://user:pass@host/repo.git',
    'https://host/repo?token=secret', 'https://host/repo#fragment', 'https://host/repo%2Fpath',
    '/projects/..', '/projects/.git', '/projects/../repo', '//host/share', 'git@host:team/.git']) {
    expect(cloneFolderName(source, false), source).toBe('');
  }
  expect(cloneFolderName('C:\\projects\\CON.git', true)).toBe('');
});
