import {
  ArrowDown, ArrowUp, Check, GitMerge, GitCompareArrows, FileDiff, GitBranch,
  Archive, Tag, History, FolderGit2, ListRestart, LayoutPanelLeft, RadioTower,
  ArchiveRestore, Split, Search, ArrowUpFromLine, ArrowDownToLine, ArrowDownUp,
  FileCode2, FolderTree, Folders, Keyboard, Settings2, GitBranchMinus
} from '@lucide/svelte';

export const commands = [
  { id: 'network:pull', label: 'Pull', icon: ArrowDown },
  { id: 'network:push', label: 'Push', icon: ArrowUp },
  { id: 'commit', label: 'Commit', icon: Check },
  { id: 'merge', label: 'Merge', icon: GitMerge },
  { id: 'compare', label: 'Compare', icon: GitCompareArrows },
  { id: 'diff', label: 'Diff', icon: FileDiff },
  { id: 'history', label: 'Log', icon: History },
  { id: 'changes', label: 'Local Changes', icon: FileCode2 },
  { id: 'tree', label: 'Browse revision tree', icon: FolderTree },
  { id: 'branch-picker', label: 'Switch branch', icon: GitBranch },
  { id: 'previous-branch', label: 'Switch to previous branch', icon: GitBranch },
  { id: 'create-branch', label: 'New branch', icon: GitBranch },
  { id: 'cleanup', label: 'Clean up merged branches', icon: GitBranchMinus },
  { id: 'network:sync', label: 'Sync and fetch', icon: ArrowDownUp },
  { id: 'network:incoming', label: 'Incoming commits', icon: ArrowDownToLine },
  { id: 'network:outgoing', label: 'Outgoing commits', icon: ArrowUpFromLine },
  { id: 'remote-settings', label: 'Remotes', icon: RadioTower },
  { id: 'worktrees', label: 'Worktrees', icon: Split },
  { id: 'backups', label: 'History backups', icon: ArchiveRestore },
  { id: 'stashes', label: 'Stashes', icon: Archive },
  { id: 'save-stash', label: 'Stash changes', icon: Archive },
  { id: 'tags', label: 'Tags', icon: Tag },
  { id: 'repo-switcher', label: 'Switch repository', icon: FolderGit2 },
  { id: 'workspace', label: 'Workspace overview', icon: Folders },
  { id: 'layout', label: 'Workspace layout', icon: LayoutPanelLeft },
  { id: 'customize', label: 'Customize toolbar', icon: Settings2 },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: Keyboard },
  { id: 'search', label: 'Focus search', icon: Search },
  { id: 'recovery', label: 'Review recovery', icon: ListRestart }
] as const;
export type CommandId = typeof commands[number]['id'];

// Search the words people use before they know which view owns an action.
export const commandTerms: Partial<Record<CommandId, string>> = {
  changes: 'stage unstage index working tree status discard',
  history: 'commit history graph',
  'branch-picker': 'checkout manage local branches',
  'create-branch': 'create branch',
  cleanup: 'cleanup delete remove local',
  tags: 'create new tag',
  'save-stash': 'save stash shelve',
  'network:push': 'publish',
  'remote-settings': 'upstream tracking settings',
  layout: 'density sidebar panes',
  workspace: 'add clone discover repositories',
  tree: 'find file at revision',
  recovery: 'resolve conflicts continue abort',
};
export type ToolbarSettings = {
  order: CommandId[];
  hidden: CommandId[];
  iconsOnly: boolean;
  keys: Partial<Record<CommandId, string>>;
};
const defaults: CommandId[] = ['network:pull', 'network:push', 'commit', 'merge', 'compare', 'diff'];
export const settingsKey = 'branchwork.toolbar';
export function readToolbar(saved: string | null = null): ToolbarSettings {
  let value: Partial<ToolbarSettings> = {};
  try { value = JSON.parse(saved ?? '{}') ?? {}; } catch { /* Reset malformed preferences. */ }
  const ids = commands.map(c => c.id);
  const valid = (list: unknown): CommandId[] => Array.isArray(list) ? list.filter(id => ids.includes(id)) : [];
  const savedOrder = valid(value.order);
  const order = [...new Set([...savedOrder, ...ids])];
  const hiddenByDefault = ids.filter(id => !defaults.includes(id));
  const hidden = Array.isArray(value.hidden)
    ? [...new Set([...valid(value.hidden), ...hiddenByDefault.filter(id => !savedOrder.includes(id))])]
    : hiddenByDefault;
  const keys: ToolbarSettings['keys'] = {};
  for (const id of ids) {
    const key = value.keys?.[id];
    if (typeof key === 'string' && /^[A-Z]$/.test(key) && !Object.values(keys).includes(key)) keys[id] = key;
  }
  return { order, hidden, iconsOnly: value.iconsOnly === true, keys };
}
