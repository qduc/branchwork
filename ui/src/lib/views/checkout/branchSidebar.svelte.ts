import { checkoutStore } from '../../stores/checkout.svelte';
import { preferences } from '../../stores/preferences.svelte';
import { toasts } from '../../stores/toast.svelte';

export type BranchScope = 'all' | 'local' | 'remote';
export type MergeScope = 'all' | 'merged' | 'unmerged';
export interface BranchSidebarSettings {
  favorites: string[];
  recent: string[];
  grouped: boolean;
  open: Record<string, boolean>;
  scope: BranchScope;
  merged: MergeScope;
}

function refs(value: unknown, prefix: string): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((ref): ref is string => typeof ref === 'string' && ref.startsWith(prefix)))] : [];
}

export function branchSidebarSettings(id: string): BranchSidebarSettings {
  const saved = (preferences.checkoutState[id] as { branches?: Partial<BranchSidebarSettings> } | undefined)?.branches ?? preferences.branchPreferences(id) as Partial<BranchSidebarSettings>;
  return {
    favorites: refs(saved?.favorites, 'refs/'),
    recent: refs(saved?.recent, 'refs/heads/').slice(0, 8),
    grouped: saved?.grouped === true,
    open: Object.fromEntries(Object.entries(saved?.open ?? {}).filter(([, open]) => typeof open === 'boolean')),
    scope: saved?.scope === 'local' || saved?.scope === 'remote' ? saved.scope : 'all',
    merged: saved?.merged === 'merged' || saved?.merged === 'unmerged' ? saved.merged : 'all',
  };
}

export function updateBranchSidebar(id: string, changes: Partial<BranchSidebarSettings>) {
  if (!id) return;
  const branches = { ...branchSidebarSettings(id), ...changes };
  preferences.rememberCheckout(id, { branches });
  if (changes.favorites || changes.grouped !== undefined) preferences.saveBranchPreferences(id, branches);
}

export function observeBranch(id: string, ref: string | undefined) {
  if (!id || !ref?.startsWith('refs/heads/')) return;
  const { recent } = branchSidebarSettings(id);
  if (recent[0] !== ref) updateBranchSidebar(id, { recent: [ref, ...recent.filter(entry => entry !== ref)].slice(0, 8) });
}

export function renameSidebarBranch(id: string, from: string, to: string) {
  const { favorites, recent } = branchSidebarSettings(id);
  if (!favorites.includes(from) && !recent.includes(from)) return;
  const renamed = (refs: string[]) => [...new Set(refs.map(ref => ref === from ? to : ref))];
  updateBranchSidebar(id, { favorites: renamed(favorites), recent: renamed(recent) });
}

export function previousBranch() {
  const { id, status, action } = checkoutStore;
  if (!id || !status) return undefined;
  const local = new Map(action?.branches?.filter(target => target.kind === 'local').map(target => [target.ref, target]));
  const previous = branchSidebarSettings(id).recent.find(ref => ref !== status.currentRef && local.has(ref));
  return previous ? local.get(previous) : undefined;
}

let switching = false;
export async function switchSidebarBranch(name: string) {
  if (switching || checkoutStore.loading || checkoutStore.busy || checkoutStore.action?.operation) return;
  switching = true;
  const checkout = checkoutStore.id;
  try { await checkoutStore.switchBranch(name); }
  catch (error) { if (checkoutStore.id === checkout) toasts.notifyError(error); }
  finally { switching = false; }
}

export function switchPreviousBranch() {
  const branch = previousBranch();
  if (branch) return switchSidebarBranch(branch.branch);
  if (checkoutStore.id) toasts.notify('No previous branch is available to switch to.', 'info');
}

export type BranchNode<T> = { name: string; path: string; entries: T[]; groups: BranchNode<T>[] };

export function groupBranchPaths<T>(entries: T[], nameOf: (entry: T) => string, grouped: boolean) {
  const root: BranchNode<T> = { name: '', path: '', entries: [], groups: [] };
  const groups = new Map<string, BranchNode<T>>();
  for (const entry of entries) {
    let parent = root;
    if (grouped) {
      const parts = nameOf(entry).split('/');
      for (const name of parts.slice(0, -1)) {
        const path = parent.path + name + '/';
        let group = groups.get(path);
        if (!group) {
          group = { name, path, entries: [], groups: [] };
          groups.set(path, group);
          parent.groups.push(group);
        }
        parent = group;
      }
    }
    parent.entries.push(entry);
  }
  return root;
}
