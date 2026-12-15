import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import FileMenu from './FileMenu.svelte';

afterEach(() => vi.unstubAllGlobals());

it('leaves the menu to the host unless the desktop requests an inline File button', () => {
  render(FileMenu);
  expect(screen.queryByRole('button', { name: 'File' })).toBeNull();
});

it('opens the native menu at the visible header and leaves Shift+F10 for object actions', async () => {
  const invoke = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  vi.stubGlobal('__BRANCHWORK_FILE_MENU__', true);
  render(FileMenu);
  const button = screen.getByRole('button', { name: 'File' });
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 4, 48, 28));
  await fireEvent.keyDown(window, { key: 'F10', shiftKey: true });
  button.setAttribute('inert', '');
  await fireEvent.keyDown(window, { key: 'F10' });
  expect(invoke).not.toHaveBeenCalled();
  button.removeAttribute('inert');
  await fireEvent.keyDown(window, { key: 'f', altKey: true });
  await fireEvent.click(button);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledWith('show_file_menu', { x: 12, y: 32 });
});
