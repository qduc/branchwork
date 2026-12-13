import type { MenuItem } from '../components/ui/ActionDropdown.svelte';
import { BranchworkClient } from '../api/client';
import { isNative, saveNativeFilePatch, saveNativePatchSeries } from '../api/transport';
import { toasts } from '../stores/toast.svelte';

export type PatchArea = 'staged' | 'unstaged' | 'working';

const labels: Record<PatchArea, string> = {
  staged: 'Export staged patch…',
  unstaged: 'Export unstaged patch…',
  working: 'Export patch since last commit…',
};

/**
 * Export is read-only, so it needs no review dialog: the menu names the scope and
 * the save step names the destination (docs/dialog-design.md, "Which actions need a dialog").
 */
export function patchExportItems(checkout: string, paths: string[], areas: (PatchArea | 'combined')[], reason?: string): MenuItem[] {
  return areas.map(area => ({
    label: area === 'combined'
      ? 'Export staged + unstaged patch…' : labels[area],
    disabled: !!reason,
    reason,
    action: () => void exportFilePatch(new BranchworkClient(checkout), area === 'combined' ? 'working' : area, paths),
  }));
}

async function download(response: Response, name: string) {
  if (!response.ok) throw new Error((await response.text()) || response.statusText);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function exportCommitPatch(checkout: string, id: string) {
  try {
    if (isNative()) {
      if (!(await saveNativePatchSeries(checkout, [id]))) return;
    } else {
      const response = await new BranchworkClient(checkout).downloadBinary('inspect', { op: 'patch', ref: id });
      await download(response, `${id.slice(0, 12)}.patch`);
    }
    toasts.notify(`Exported patch for ${id.slice(0, 7)}.`, 'success');
  } catch (cause) {
    toasts.notifyError(cause);
  }
}

export async function exportFilePatch(client: BranchworkClient, area: PatchArea, paths: string[]) {
  try {
    const { token } = await client.reviewFilePatch(area, paths);
    if (isNative()) {
      if (!(await saveNativeFilePatch(client.checkout ?? '', area, paths, token))) return;
    } else {
      const response = await client.downloadBinary('file-patch', { area, mode: 'download', token }, paths.join('\0'));
      await download(response, `${area}-changes.patch`);
    }
    toasts.notify(isNative() ? 'Saved patch.' : 'Downloaded patch.', 'success');
  } catch (cause) {
    toasts.notifyError(cause);
  }
}
