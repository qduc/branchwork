import type { BranchTarget } from '../types/git';
import type { MenuItem } from '../components/ui/ActionDropdown.svelte';
import { copyText } from '../clipboard';

export function branchActions(
  branch: BranchTarget, currentRef: string | undefined,
  dispatch: (action: string) => void, checkout: (name: string) => void, checkoutUnavailable?: string
): MenuItem[] {
  const current = branch.ref === currentRef;
  const reason = current ? 'Already checked out' : undefined;
  const local = branch.kind === 'local';
  const items: MenuItem[] = [
    { label: 'Compare with HEAD', disabled: current, reason, action: () => dispatch(`compare:${branch.ref}`) },
    { label: 'Compare with working tree', action: () => dispatch(`working:${branch.ref}`) },
    { label: 'Copy branch name', action: () => copyText(branch.branch, 'Branch name') },
    { divider: true, label: '' }
  ];
  if (local) items.push({ label: 'Checkout', disabled: current || !!checkoutUnavailable, reason: reason ?? checkoutUnavailable, action: () => checkout(branch.branch) });
  items.push(
    { label: 'New branch from here…', action: () => dispatch(`create-branch:${branch.oid}`) },
    { label: 'Merge into current branch…', disabled: current, reason, action: () => dispatch(`merge:${branch.ref}`) },
    { label: 'Rebase current branch onto this branch…', disabled: current, reason, action: () => dispatch(`rebase:${branch.ref}`) }
  );
  if (local) items.push(
    { label: 'Rename branch…', action: () => dispatch(`rename:${branch.ref}`) },
    { label: 'Delete merged branch…', danger: true, disabled: current, reason, action: () => dispatch(`delete:${branch.ref}`) }
  );
  return items;
}
