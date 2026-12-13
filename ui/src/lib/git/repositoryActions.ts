import { isNative, revealNativeRepository } from '../api/transport';
import { copyText } from '../clipboard';
import type { MenuItem } from '../components/ui/ActionDropdown.svelte';
import { toasts } from '../stores/toast.svelte';

/** Use the clicked repository, including when it isn't the active checkout. */
export function repositoryLocationActions(id: string, path: string, unavailable = false): MenuItem[] {
  const items: MenuItem[] = [
    { label: 'Copy repository path', action: () => copyText(path, 'Repository path') },
  ];
  if (isNative()) items.push({
    label: navigator.platform.startsWith('Mac') ? 'Reveal in Finder'
      : navigator.platform.startsWith('Win') ? 'Reveal in File Explorer' : 'Reveal in File Manager',
    disabled: unavailable,
    reason: unavailable ? 'Repository unavailable' : undefined,
    action: async () => {
      try { await revealNativeRepository(id); }
      catch (cause) { toasts.notifyError(cause); }
    }
  });
  return items;
}
