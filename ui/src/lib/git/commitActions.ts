import type { MenuItem } from '../components/ui/ActionDropdown.svelte';
import { copyText } from '../clipboard';

/**
 * Every action on one commit, shared by the Log row's context menu and the
 * inspector's "Commit actions" button so both offer the same commands (DESIGN.md §2, §10).
 * Grouped as inspection, new commits and refs, history rewrites, then the destructive reset.
 */
export function commitActions(id: string, head: string | undefined, dispatch: (action: string) => void,
  author?: string, onauthor?: (author: string) => void, selected?: string): MenuItem[] {
  const isHead = !!head && id === head;
  return [
    { label: 'Compare with HEAD', action: () => dispatch(`compare:${id}`) },
    ...(selected && selected !== id && selected !== head ? [{ label: `Compare with selected ${selected.slice(0, 10)}`, action: () => dispatch(`compare-pair:${selected}:${id}`) }] : []),
    { label: 'Compare with working tree', action: () => dispatch(`working:${id}`) },
    { label: 'Browse tree', action: () => dispatch(`tree:${id}`) },
    ...(author && onauthor ? [{ label: `Filter by author · ${author}`, action: () => onauthor(author) }] : []),
    { label: 'Copy commit ID', action: () => copyText(id, 'Commit ID') },
    { label: 'Export commit patch (first parent)…', action: () => dispatch(`export-commit:${id}`) },
    { label: '', divider: true },
    { label: 'Create branch…', action: () => dispatch(`create-branch:${id}`) },
    { label: 'Create tag…', action: () => dispatch(`tag:${id}`) },
    { label: 'Check out revision…', action: () => dispatch(`checkout:${id}`) },
    { label: 'Cherry-pick…', action: () => dispatch(`cherry-pick:${id}`) },
    { label: 'Cherry-pick to another branch…', action: () => dispatch(`batch-pick:${id}`) },
    { label: 'Revert…', action: () => dispatch(`revert:${id}`) },
    { label: 'Create fixup commit…', action: () => dispatch(`fixup:${id}`) },
    { label: 'Create squash commit…', action: () => dispatch(`squash:${id}`) },
    { label: '', divider: true },
    isHead
      ? { label: 'Edit latest commit message…', action: () => dispatch(`reword:${id}`) }
      : { label: 'Edit commit message…', action: () => dispatch(`rewrite-reword:${id}`) },
    ...(isHead ? [{ label: 'Undo latest commit…', action: () => dispatch(`undo:${id}`) }] : []),
    { label: 'Squash through HEAD…', disabled: isHead, reason: isHead ? 'Choose an older commit to squash through HEAD' : undefined, action: () => dispatch(`rewrite-squash:${id}`) },
    { label: 'Drop commit…', action: () => dispatch(`rewrite-drop:${id}`) },
    { label: 'Edit history…', action: () => dispatch(`interactive-rebase:${id}`) },
    { label: 'Review autosquash…', action: () => dispatch(`autosquash:${id}`) },
    { label: 'Reset to this commit…', danger: true, action: () => dispatch(`reset:${id}`) },
  ];
}
