import type { MenuItem } from '../components/ui/ActionDropdown.svelte';
import { BranchworkClient } from '../api/client';
import { isNative, saveNativeFilePatch } from '../api/transport';
import { toasts } from '../stores/toast.svelte';
import type { ChangedFile } from '../types/git';

export type PatchArea = 'staged' | 'unstaged' | 'working';

const labels: Record<PatchArea, string> = {
  staged: 'Export staged patch…',
  unstaged: 'Export unstaged patch…',
  working: 'Export patch since last commit…',
};

/**
 * Export is read-only, so it needs no review dialog: the menu names the scope and
 * the save step names the destination (docs/dialog-design.md, "Which actions need a dialog").
 * Each area only lists the paths that actually have changes there.
 */
export function patchExportItems(checkout: string, files: ChangedFile[], paths: string[], reason?: string): MenuItem[] {
  const staged = new Set(files.filter(file => file.staged).map(file => file.path));
  const unstaged = new Set(files.filter(file => !file.staged && !file.conflicts).map(file => file.path));
  const scoped: Record<PatchArea, string[]> = {
    staged: paths.filter(path => staged.has(path)),
    unstaged: paths.filter(path => unstaged.has(path)),
    working: paths,
  };
  return (['staged', 'unstaged', 'working'] as const)
    .filter(area => scoped[area].length)
    .map(area => ({
      label: labels[area],
      disabled: !!reason,
      reason,
      action: () => void exportFilePatch(new BranchworkClient(checkout), area, scoped[area]),
    }));
}

export async function exportFilePatch(client: BranchworkClient, area: PatchArea, paths: string[]) {
  try {
    const { token } = await client.reviewFilePatch(area, paths);
    if (isNative()) {
      if (!(await saveNativeFilePatch(client.checkout ?? '', area, paths, token))) return;
    } else {
      const response = await client.downloadBinary('file-patch', { area, mode: 'download', token }, paths.join('\0'));
      if (!response.ok) throw new Error((await response.text()) || response.statusText);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${area}-changes.patch`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
    toasts.notify(isNative() ? 'Saved patch.' : 'Downloaded patch.', 'success');
  } catch (cause) {
    toasts.notifyError(cause);
  }
}
