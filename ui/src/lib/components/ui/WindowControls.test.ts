import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import WindowControls from './WindowControls.svelte';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const frame = {
    minimize: vi.fn(), toggleMaximize: vi.fn(), close: vi.fn(), startDragging: vi.fn(),
    isMaximized: vi.fn().mockResolvedValue(false),
  };
  vi.stubGlobal('__TAURI__', { window: { getCurrentWindow: () => frame } });
  render(WindowControls);
  return frame;
}

it('leaves clicks on controls alone and only starts a drag after movement', async () => {
  const frame = setup();
  const strip = screen.getByRole('group', { name: 'Window controls' });
  const icon = screen.getByRole('button', { name: 'Minimize' }).querySelector('svg')!;
  await fireEvent.mouseDown(icon, { detail: 2 });
  await fireEvent.mouseMove(strip, { buttons: 1, clientX: 10 });
  expect(frame.toggleMaximize).not.toHaveBeenCalled();
  await fireEvent.mouseDown(strip, { detail: 1 });
  await fireEvent.mouseMove(strip, { buttons: 1, clientX: 1 });
  await fireEvent.mouseUp(strip);
  await fireEvent.mouseDown(strip, { detail: 2 });
  expect(frame.toggleMaximize).toHaveBeenCalledTimes(1);
  expect(frame.startDragging).not.toHaveBeenCalled();
  await fireEvent.mouseDown(strip, { detail: 1 });
  await fireEvent.mouseMove(strip, { buttons: 1, clientX: 8 });
  await fireEvent.mouseMove(strip, { buttons: 1, clientX: 16 });
  expect(frame.startDragging).toHaveBeenCalledTimes(1);
});

it('tracks the real maximized state and uses the normal window close path', async () => {
  const frame = setup();
  await fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
  expect(frame.toggleMaximize).toHaveBeenCalledOnce();
  frame.isMaximized.mockResolvedValue(true);
  await fireEvent.resize(window);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Restore' })).toBeTruthy());
  await fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  expect(frame.toggleMaximize).toHaveBeenCalledTimes(2);
  await fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
  expect(frame.minimize).toHaveBeenCalledOnce();
  await fireEvent.click(screen.getByRole('button', { name: 'Close window' }));
  expect(frame.close).toHaveBeenCalledOnce();
});
