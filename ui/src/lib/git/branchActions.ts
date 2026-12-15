import type { BranchTarget } from '../types/git';
import type { MenuItem } from '../components/ui/ActionDropdown.svelte';
import { copyText } from '../clipboard';

export function branchCommands(
  branch: BranchTarget, currentRef: string | undefined, dispatch: (action: string) => void,
  checkout: (name: string) => void, checkoutUnavailable?: string
) {
  const current = branch.ref === currentRef;
  const reason = current ? 'Already checked out' : undefined;
  const integrationBlock = reason ?? (currentRef === '' ? 'Check out a local branch first' : undefined);
  return {
    compare: { label: 'Compare with HEAD', disabled: current, reason, action: () => dispatch(`compare:${branch.ref}`) },
    working: { label: 'Compare with working tree', action: () => dispatch(`working:${branch.ref}`) },
    copy: { label: 'Copy branch name', action: () => copyText(branch.branch, 'Branch name') },
    checkout: { label: 'Checkout', disabled: current || !!checkoutUnavailable, reason: reason ?? checkoutUnavailable, action: () => checkout(branch.branch) },
    create: { label: 'New branch from here…', action: () => dispatch(`create-branch:${branch.oid}`) },
    merge: { label: 'Merge into current branch…', disabled: !!integrationBlock, reason: integrationBlock, action: () => dispatch(`merge:${branch.ref}`) },
    rebase: { label: 'Rebase current branch onto this branch…', disabled: !!integrationBlock, reason: integrationBlock, action: () => dispatch(`rebase:${branch.ref}`) },
    rename: { label: 'Rename branch…', action: () => dispatch(`rename:${branch.ref}`) },
    remove: { label: 'Delete merged branch…', danger: true, disabled: current, reason, action: () => dispatch(`delete:${branch.ref}`) },
  };
}

export function branchActions(
  branch: BranchTarget, currentRef: string | undefined,
  dispatch: (action: string) => void, checkout: (name: string) => void, checkoutUnavailable?: string
): MenuItem[] {
  const commands = branchCommands(branch, currentRef, dispatch, checkout, checkoutUnavailable);
  const local = branch.kind === 'local';
  return [
    commands.compare, commands.working, commands.copy, { divider: true, label: '' },
    ...(local ? [commands.checkout] : []),
    commands.create, commands.merge, commands.rebase,
    ...(local ? [commands.rename, commands.remove] : []),
  ];
}
