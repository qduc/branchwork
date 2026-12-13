import { checkoutStore } from '../../stores/checkout.svelte';
import { workspaceStore } from '../../stores/workspace.svelte';

// Use the same distinguishing folders as the repository switcher. Capture
// plain strings so a delayed result can still name its original checkout.
export function reviewCheckout(id: string) {
  const status = checkoutStore.id === id ? checkoutStore.status : null;
  const { label, path } = workspaceStore.repositoryIdentity(id, status);
  return { label: label ?? id, path, branch: status?.branch };
}
