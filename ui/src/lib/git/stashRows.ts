import type { StashEntry } from '../types/git';

// Slots shift on push and drop. Preserve the menu opener across a refresh,
// using the slot only when Git lists the same stash object more than once.
export function stashRowKey(entries: StashEntry[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of entries) {
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  return ({ id, slot }: StashEntry) => repeated.has(id) ? id + ':' + slot : id;
}
