import {
  Cherry, Copy, GitBranch, GitBranchPlus, GitCompare, GitMerge, History,
  ListTree, LogIn, MoreHorizontal, RotateCcw, Undo2,
} from '@lucide/svelte';
import type { ContextItem } from '../components/ui/ActionContextMenu.svelte';
import type { BranchTarget, CommitRow } from '../types/git';
import { branchCommands } from './branchActions';
import { copyText } from '../clipboard';
import { checkoutStore } from '../stores/checkout.svelte';
import { switchSidebarBranch } from '../views/checkout/branchSidebar.svelte';

type Dispatch = (action: string) => void;

function branchLabel(target: BranchTarget) {
  return target.kind === 'local' ? target.branch : `${target.branch} · Remote`;
}

function branchItems(target: BranchTarget, dispatch: Dispatch, occupied?: string, heading?: string): ContextItem[] {
  const { branch, ref, oid, kind } = target;
  const local = kind === 'local';
  const currentRef = checkoutStore.status?.currentRef;
  const destination = currentRef?.replace(/^refs\/heads\//, '');
  const busy = checkoutStore.loading || checkoutStore.busy || checkoutStore.action?.operation;
  const unavailable = occupied ? `Checked out at ${occupied}`
    : busy ? 'The checkout is busy' : undefined;
  const commands = branchCommands(target, currentRef, dispatch, switchSidebarBranch, unavailable);
  const items: ContextItem[] = [];
  if (local) items.push({ ...commands.checkout, branch: heading, icon: LogIn, label: 'Checkout branch' });
  items.push({
    ...commands.merge, branch: local ? undefined : heading, icon: GitMerge,
    label: destination ? `Merge into ${destination}…` : commands.merge.label,
  }, {
    icon: MoreHorizontal, label: 'Branch actions', ref, submenuTitle: branchLabel(target),
    submenu: [
      commands.copy,
      ...(local ? [
        { ...commands.rename, label: 'Rename…' },
        { label: 'Push…', action: () => dispatch(`push-branch:${ref}:${oid}`) },
        { label: 'Set upstream…', action: () => dispatch(`remote-settings:${ref}`) },
      ] : []),
      commands.rebase,
      ...(local ? [{ ...commands.remove, disabled: commands.checkout.disabled, reason: commands.checkout.reason }] : []),
    ],
  });
  return items;
}

export function commitActions(row: CommitRow, head: string | undefined, dispatch: Dispatch,
  onauthor?: (author: string) => void, selected?: string, worktree?: (target: BranchTarget) => string | undefined): ContextItem[] {
  const { id, author } = row;
  const isHead = !!head && id === head;
  const command = (label: string, name: string) => ({ label, action: () => dispatch(`${name}:${id}`) });
  const branches = checkoutStore.branchesByCommit.get(id) ?? [];
  const branchSection: ContextItem[] = branches.length > 1 ? [{
    icon: GitBranch, label: `Branches (${branches.length})`,
    submenu: branches.map(branch => ({
      icon: GitBranch, label: branchLabel(branch),
      submenu: branchItems(branch, dispatch, worktree?.(branch)),
    })),
  }] : branches.flatMap(branch => branchItems(branch, dispatch, worktree?.(branch), branchLabel(branch)));
  return [
    ...branchSection,
    { group: 'COMMIT', icon: GitCompare, label: 'Compare', submenu: [
      command('Compare with HEAD', 'compare'),
      ...(selected && selected !== id && selected !== head
        ? [command(`Compare with selected ${selected.slice(0, 10)}`, `compare-pair:${selected}`)] : []),
      command('Compare with working tree', 'working'),
    ] },
    { icon: Copy, label: 'Copy commit ID', action: () => copyText(id, 'Commit ID') },
    { icon: ListTree, ...command('Browse tree', 'tree') },
    { icon: GitBranchPlus, label: 'Create branch or tag', submenu: [
      command('Create branch…', 'create-branch'), command('Create tag…', 'tag'),
    ] },
    { group: 'HISTORY', icon: Cherry, ...command('Cherry-pick…', 'cherry-pick') },
    { icon: Undo2, ...command('Revert…', 'revert') },
    { icon: History, label: 'More history actions', submenu: [
      ...(author && onauthor ? [{ label: `Filter by author · ${author}`, action: () => onauthor(author) }] : []),
      command('Export commit patch (first parent)…', 'export-commit'),
      command('Check out revision…', 'checkout'),
      command('Cherry-pick to another branch…', 'batch-pick'),
      command('Create fixup commit…', 'fixup'),
      command('Create squash commit…', 'squash'),
      { label: '', divider: true },
      ...(isHead ? [command('Edit latest commit message…', 'reword'), command('Undo latest commit…', 'undo')]
        : [command('Edit commit message…', 'rewrite-reword')]),
      { ...command('Squash through HEAD…', 'rewrite-squash'), disabled: isHead, reason: isHead ? 'Choose an older commit to squash through HEAD' : undefined },
      command('Drop commit…', 'rewrite-drop'),
      command('Edit history…', 'interactive-rebase'),
      command('Review autosquash…', 'autosquash'),
    ] },
    { icon: RotateCcw, danger: true, ...command('Reset to this commit…', 'reset') },
  ];
}
