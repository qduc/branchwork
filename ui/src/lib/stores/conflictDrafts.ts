import { SvelteMap } from 'svelte/reactivity';
import type { ActionSnapshot, ConflictDetails } from '../types/git';

// Only edited text lives here, never a stage command, marker acknowledgement or cached Git review.
type Draft = {
  checkout: string;
  file: string;
  operation: string;
  stamp?: string;
  sides: string;
  token: string;
  text: string;
  block: number;
};
const drafts = new SvelteMap<string, Draft>();
const key = (checkout: string, file: string) => JSON.stringify([checkout, file]);
const sides = (review: ConflictDetails) => JSON.stringify([
  review.sideNames.ours, review.sideNames.theirs, review.sides.map(side => [side.stage, side.oid])
]);

export function hasConflictDraft(checkout: string, file: string) {
  return drafts.has(key(checkout, file));
}

export function forgetConflictDraft(checkout: string, file: string) {
  drafts.delete(key(checkout, file));
}

export function restoreConflictDraft(checkout: string, review: ConflictDetails) {
  const draft = drafts.get(key(checkout, review.file));
  if (draft && (draft.operation !== review.operation || draft.sides !== sides(review))) {
    forgetConflictDraft(checkout, review.file);
    return;
  }
  return draft;
}

export function saveConflictDraft(checkout: string, review: ConflictDetails, stamp: string | undefined,
  token: string, text: string, block: number) {
  if (text === review.worktree.text) return forgetConflictDraft(checkout, review.file);
  const { file, operation } = review;
  drafts.set(key(checkout, file), { checkout, file, operation, stamp, sides: sides(review), token, text, block });
}

export function pruneConflictDrafts(checkout: string, action: ActionSnapshot) {
  for (const [id, draft] of drafts) {
    if (draft.checkout === checkout && (!action.conflicts?.includes(draft.file) ||
        draft.operation !== action.operation || (draft.stamp && draft.stamp !== action.recovery?.stamp))) {
      drafts.delete(id);
    }
  }
}
