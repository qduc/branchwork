import { getContext, setContext } from 'svelte';
import { BranchworkClient } from '../../api/client';
import { checkoutStore } from '../../stores/checkout.svelte';
import type { BranchTarget } from '../../types/git';

const key = Symbol('logBranches');
export function provideBranchInfo() {
  setContext(key, createBranchInfo());
}

export function logBranchInfo() {
  return getContext<ReturnType<typeof createBranchInfo> | undefined>(key);
}

// Share the Log's single worktree and merge-status read, even with the sidebar hidden.
export function createBranchInfo(enabled = () => true) {
  const currentRef = $derived(checkoutStore.status?.currentRef);
  const head = $derived(checkoutStore.status?.head);
  const targets = $derived(checkoutStore.action?.branches ?? []);
  type BranchSummary = Awaited<ReturnType<BranchworkClient['branchSummary']>>;
  let metadata = $state.raw<{ checkout: string; ref: string; snapshot: BranchSummary } | null>(null);
  const summary = $derived(metadata && metadata.checkout === checkoutStore.id && metadata.ref === currentRef ? metadata.snapshot : null);
  let reviewing = $state(false);
  const detailsByRef = $derived(new Map(summary?.head === head ? summary?.branches.map(item => [item.ref, item]) : []));
  function details(target?: BranchTarget) {
    const entry = target && detailsByRef.get(target.ref);
    return entry?.oid === target?.oid ? entry : undefined;
  }
  $effect(() => {
    const checkout = checkoutStore.id;
    if (!checkout || !enabled() || currentRef === undefined || !targets.length) {
      metadata = null;
      reviewing = false;
      return;
    }
    const client = new BranchworkClient(checkout);
    const ref = currentRef;
    let active = true;
    reviewing = true;
    void client.branchSummary().then(snapshot => {
      if (active && checkoutStore.id === checkout && Array.isArray(snapshot?.branches)) metadata = { checkout, ref, snapshot };
    }).catch(() => { if (active) metadata = null; }).finally(() => { if (active) reviewing = false; });
    return () => { active = false; };
  });

  return {
    details,
    worktree: (target: BranchTarget) => details(target)?.worktree,
    get reviewing() { return reviewing; },
    get summary() { return summary; },
  };
}
