import { toasts } from './toast.svelte';

// Storage can be disabled or fill up mid-operation. Keep the latest edits in
// this window, even when a view remounts, and keep Git results independent.
const localChanges = new Map<string, string | null>();
const sessionChanges = new Map<string, string | null>();
let warned = false;

function warn() {
  if (warned) return;
  warned = true;
  queueMicrotask(() => toasts.notify(
    'Storage is full or unavailable. Recent settings and drafts may be lost when you reload or close this window.', 'warning',
  ));
}

// Callers that merge edits into a shared value need the latest persisted
// version, even when this window has unsaved changes. They report failures inline.
export function readStoredSetting(key: string, session = false) {
  try { return (session ? sessionStorage : localStorage).getItem(key); }
  catch { return undefined; }
}

export function writeStoredSetting(key: string, value: string | null, session = false) {
  try {
    const storage = session ? sessionStorage : localStorage;
    if (value === null) storage.removeItem(key);
    else if (storage.getItem(key) !== value) storage.setItem(key, value);
    return true;
  } catch { return false; }
}

export function readSetting(key: string, session = false): string | null {
  const changes = session ? sessionChanges : localChanges;
  if (changes.has(key)) return changes.get(key) ?? null;
  const value = readStoredSetting(key, session);
  if (value === undefined) warn();
  return value ?? null;
}

export function saveSetting(key: string, value: string | null, session = false): boolean {
  const changes = session ? sessionChanges : localChanges;
  if (writeStoredSetting(key, value, session)) {
    changes.delete(key);
    return true;
  }
  changes.set(key, value);
  warn();
  return false;
}
