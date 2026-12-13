import { preferences } from './preferences.svelte';

/**
 * A diff tab. `parent` picks one of the commit's own parents; `base` compares the commit
 * against any other commit, with `labels` naming both sides as the user chose them.
 */
export type CommitDiffEntry = { id: string; file: string; parent?: string; oldPath?: string; base?: string; labels?: [string, string] };

export type OpenCommitDiff = (entry: CommitDiffEntry, mode?: 'pin' | 'resume') => void;

interface SavedDiffTabs {
  pinned: CommitDiffEntry[];
  preview: CommitDiffEntry | null;
  recent: string[];
}

export function diffTabKey(entry: CommitDiffEntry): string {
  const key: unknown[] = [entry.id, entry.file, entry.parent, entry.oldPath];
  // Keys of commit diffs saved before comparisons existed stay unchanged.
  if (entry.base) key.push(entry.base);
  return JSON.stringify(key);
}

function isDiffEntry(value: unknown): value is CommitDiffEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<CommitDiffEntry>;
  return typeof entry.id === 'string' && typeof entry.file === 'string'
    && (entry.parent === undefined || typeof entry.parent === 'string')
    && (entry.oldPath === undefined || typeof entry.oldPath === 'string')
    && (entry.base === undefined || typeof entry.base === 'string')
    && (entry.labels === undefined || (Array.isArray(entry.labels) && entry.labels.length === 2 && entry.labels.every(label => typeof label === 'string')));
}

function readDiffTabs(checkoutId: string) {
  const checkout = preferences.checkoutState[checkoutId] as {
    diffTabs?: Partial<SavedDiffTabs>;
  } | undefined;
  const saved = checkout?.diffTabs;
  const active = activeDiff(checkoutId);
  const valid = Array.isArray(saved?.pinned) ? saved.pinned.filter(isDiffEntry) : [];
  const pins = new Map(valid.map(entry => [diffTabKey(entry), entry]));
  const pinned = [...pins.values()];
  const recent = Array.isArray(saved?.recent) ? saved.recent : [];
  // Before tabs were introduced, the active diff was the only saved entry.
  const activePreview = active && !pins.has(diffTabKey(active)) ? active : null;
  const preview = activePreview ?? (isDiffEntry(saved?.preview) && !pins.has(diffTabKey(saved.preview)) ? saved.preview : null);
  return { active, pinned, preview, recent };
}

function saveDiffTabs(checkoutId: string, active: CommitDiffEntry | null, tabs: SavedDiffTabs) {
  const key = active && diffTabKey(active);
  const recent = key && tabs.pinned.some(entry => diffTabKey(entry) === key)
    ? [key, ...tabs.recent.filter(previous => previous !== key)]
    : tabs.recent;
  preferences.rememberCheckout(checkoutId, {
    diffOverlay: active,
    diffTabs: { ...tabs, recent },
  });
}

export function activeDiff(checkoutId: string) {
  const checkout = preferences.checkoutState[checkoutId] as { diffOverlay?: unknown } | undefined;
  return isDiffEntry(checkout?.diffOverlay) ? checkout.diffOverlay : null;
}

export function getDiffTabs(checkoutId: string) {
  const { pinned, preview } = readDiffTabs(checkoutId);
  const tabs = pinned.map(entry => ({ entry, key: diffTabKey(entry), pinned: true }));
  if (preview) tabs.push({ entry: preview, key: diffTabKey(preview), pinned: false });
  return tabs;
}

export function lastPinnedDiffTab(checkoutId: string): CommitDiffEntry | null {
  const { pinned, recent } = readDiffTabs(checkoutId);
  for (const key of recent) {
    const entry = pinned.find(tab => diffTabKey(tab) === key);
    if (entry) return entry;
  }
  return pinned.at(-1) ?? null;
}

export function openDiffTab(checkoutId: string, entry: CommitDiffEntry, pin = false) {
  const { pinned, preview, recent } = readDiffTabs(checkoutId);
  const key = diffTabKey(entry);
  const existing = pinned.some(tab => diffTabKey(tab) === key);
  const otherPreview = preview && diffTabKey(preview) !== key ? preview : null;
  saveDiffTabs(checkoutId, entry, {
    pinned: pin && !existing ? [...pinned, entry] : pinned,
    preview: pin || existing ? otherPreview : entry,
    recent,
  });
}

export function closeDiffTab(checkoutId: string, key: string): CommitDiffEntry | null {
  const { active, pinned, preview, recent } = readDiffTabs(checkoutId);
  const tabs = preview ? [...pinned, preview] : pinned;
  const index = tabs.findIndex(entry => diffTabKey(entry) === key);
  if (index === -1) return active;
  const next = active && diffTabKey(active) === key ? tabs[index + 1] ?? tabs[index - 1] ?? null : active;
  saveDiffTabs(checkoutId, next, {
    pinned: pinned.filter(entry => diffTabKey(entry) !== key),
    preview: preview && diffTabKey(preview) !== key ? preview : null,
    recent: recent.filter(previous => previous !== key),
  });
  return next;
}

export function hideDiffTabs(checkoutId: string) {
  const { pinned, recent } = readDiffTabs(checkoutId);
  saveDiffTabs(checkoutId, null, { pinned, preview: null, recent });
}

export function closeDiffTabsAround(checkoutId: string, key: string, scope: 'others' | 'right') {
  const { active, pinned, preview, recent } = readDiffTabs(checkoutId);
  const entries = preview ? [...pinned, preview] : pinned;
  const index = entries.findIndex(entry => diffTabKey(entry) === key);
  if (index < 0) return active;
  const kept = new Set((scope === 'others' ? [entries[index]] : entries.slice(0, index + 1)).map(diffTabKey));
  const next = active && kept.has(diffTabKey(active)) ? active : entries[index];
  saveDiffTabs(checkoutId, next, {
    pinned: pinned.filter(entry => kept.has(diffTabKey(entry))),
    preview: preview && kept.has(diffTabKey(preview)) ? preview : null,
    recent: recent.filter(previous => kept.has(previous)),
  });
  return next;
}

export interface DiffReviewFile { path: string; oldPath?: string }
interface ReviewState { filesByTab: Record<string, DiffReviewFile>; reviewedByCommit: Record<string, string[]> }
const emptyReview: ReviewState = { filesByTab: {}, reviewedByCommit: {} };

export function getDiffReview(checkoutId: string): ReviewState {
  const checkout = preferences.checkoutState[checkoutId] as { diffReview?: ReviewState } | undefined;
  const saved = checkout?.diffReview;
  return saved ? {
    filesByTab: saved.filesByTab ?? {},
    reviewedByCommit: saved.reviewedByCommit ?? {},
  } : emptyReview;
}

export function rememberReviewFile(checkoutId: string, tab: string, file: DiffReviewFile | null) {
  const review = getDiffReview(checkoutId);
  const filesByTab = { ...review.filesByTab };
  if (file) filesByTab[tab] = { path: file.path, oldPath: file.oldPath };
  else if (Object.hasOwn(filesByTab, tab)) delete filesByTab[tab];
  else return;
  preferences.rememberCheckout(checkoutId, { diffReview: { ...review, filesByTab } });
}

export function getDiffReviewFile(checkoutId: string, entry: CommitDiffEntry): DiffReviewFile | null {
  return getDiffReview(checkoutId).filesByTab[diffTabKey(entry)] ?? null;
}

export function restoreDiffLocation(checkoutId: string, entry: CommitDiffEntry, reviewFile: DiffReviewFile | null, pin = false) {
  rememberReviewFile(checkoutId, diffTabKey(entry), reviewFile);
  openDiffTab(checkoutId, entry, pin);
}

export function toggleReviewedFile(checkoutId: string, comparison: string, file: string) {
  const review = getDiffReview(checkoutId);
  const paths = review.reviewedByCommit[comparison] ?? [];
  const reviewed = paths.includes(file) ? paths.filter(path => path !== file) : [...paths, file];
  preferences.rememberCheckout(checkoutId, { diffReview: {
    ...review,
    reviewedByCommit: { ...review.reviewedByCommit, [comparison]: reviewed },
  } });
}
