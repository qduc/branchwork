import { afterEach, expect, it, vi } from 'vitest';
import { toasts } from './toast.svelte';
import { preferences } from './preferences.svelte';
import { readSetting, saveSetting } from './storage';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const item of toasts.items) toasts.dismiss(item.id);
});

it('keeps settings, drafts and successful Git results usable when storage fills up', async () => {
  const old = 'refs/heads/earlier';
  const current = 'refs/heads/current';
  preferences.rememberBranch('example', 'earlier', old);
  preferences.setDraft('example', 'Remember this');
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  preferences.renameBranchDraft('example', old, current);
  preferences.rememberBranch('example', 'current', current);
  expect(preferences.drafts[preferences.draftKey('example', current)]).toBe('Remember this');
  expect(saveSetting('choice', 'everywhere')).toBe(false);
  expect(saveSetting('choice', 'here', true)).toBe(false);
  expect(readSetting('choice')).toBe('everywhere');
  expect(readSetting('choice', true)).toBe('here');
  await Promise.resolve();
  expect(toasts.items.map(item => item.tone)).toEqual(['warning']);
  full.mockRestore();
  expect(saveSetting('choice', 'new')).toBe(true);
  expect(localStorage.getItem('choice')).toBe('new');
  expect(readSetting('choice')).toBe('new');
});

it('keeps clearing and changing settings in memory if access itself is denied', () => {
  vi.stubGlobal('localStorage', {
    getItem() { throw new DOMException('Disabled', 'SecurityError'); },
    removeItem() { throw new DOMException('Disabled', 'SecurityError'); },
  });
  expect(readSetting('disabled')).toBeNull();
  expect(saveSetting('disabled', 'new')).toBe(false);
  expect(readSetting('disabled')).toBe('new');
  expect(saveSetting('disabled', null)).toBe(false);
  expect(readSetting('disabled')).toBeNull();
});
