import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BranchworkClient } from '../../api/client';
import { checkoutStore } from '../../stores/checkout.svelte';
import RecoveryPanel from './RecoveryPanel.svelte';

const paused = (conflicts: string[]) => ({
  operation: 'rebase', conflicts, rebasing: 'topic',
  recovery: { token: 'review', continue: !conflicts.length, skip: true, abort: true },
});

beforeEach(() => {
  checkoutStore.id = 'recovery-test';
  vi.spyOn(checkoutStore, 'refreshAfterOperation').mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  checkoutStore.id = '';
});

it('shows conflicts in place and resolves each file from its row', async () => {
  vi.spyOn(BranchworkClient.prototype, 'runAction').mockResolvedValue(paused(['src/a.ts']));
  const onaction = vi.fn();
  render(RecoveryPanel, { onaction });
  expect(await screen.findByText('Resolve 1 file to continue')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', true);
  await fireEvent.click(screen.getByRole('button', { name: 'Resolve…' }));
  expect(onaction).toHaveBeenCalledWith('conflict:src/a.ts');
});

it('continues directly but asks before abort discards resolutions', async () => {
  const run = vi.spyOn(BranchworkClient.prototype, 'runAction').mockImplementation(async (op: string) =>
    (op === 'state' ? paused([]) : { ok: true }) as never);
  render(RecoveryPanel, { onaction: vi.fn() });
  await fireEvent.click(await screen.findByRole('button', { name: 'Abort…' }));
  expect(run.mock.calls.filter(([op]) => op === 'recover')).toEqual([]);
  expect(screen.getByRole('dialog', { name: 'Abort rebase' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(run).toHaveBeenCalledWith('recover', { decision: 'continue', token: 'review' }, ''));
  expect(screen.queryByRole('dialog')).toBeNull();
});
