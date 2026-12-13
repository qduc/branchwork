import type { MenuItem } from '../components/ui/ActionDropdown.svelte';
import { copyText } from '../clipboard';
import type { TagItem } from '../types/git';

export function tagActions(
  { id, name }: TagItem, dispatch: (command: string) => void,
  openCommit = (oid: string) => dispatch(`show-commit:${oid}`),
): MenuItem[] {
  const commitAction = (label: string, action: (oid: string) => void): MenuItem => ({
    label, disabled: !id, reason: id ? undefined : 'This tag does not point to a commit.',
    action: () => { if (id) action(id); },
  });
  return [
    commitAction('Open tagged commit', openCommit),
    commitAction('Browse tagged tree', oid => dispatch(`tree:${oid}`)),
    commitAction('Compare with HEAD', oid => dispatch(`compare:${oid}`)),
    commitAction('Compare with working tree', oid => dispatch(`working:${oid}`)),
    commitAction('Export commit patch (first parent)…', oid => dispatch(`export-commit:${oid}`)),
    { label: 'Copy tag name', action: () => copyText(name, 'Tag name') },
    { divider: true, label: '' },
    commitAction('Create branch from tag…', oid => dispatch(`create-branch:${oid}`)),
  ];
}
