import { BranchworkClient } from '../api/client';
import type { CommitDiffEntry } from '../stores/diffTabs.svelte';
import type { ChangedFile, CompareSummary } from '../types/git';

export type ComparisonBase = 'tip' | 'merge-base';
export type ComparisonRequest = { from: string; to: string; base: ComparisonBase };

const remembered = new Map<string, ComparisonRequest>();

/** The last comparison submitted in a checkout, so Compare reopens where the user left it. */
export function rememberedComparison(checkout: string) { return remembered.get(checkout); }

export function comparisonLabel(revision: string) {
  return /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(revision) ? revision.slice(0, 12) : revision.replace(/^refs\/(heads|remotes)\//, '');
}

export async function loadUniqueCommits(checkout: string, request: ComparisonRequest) {
  const from = request.from.trim();
  const to = request.to.trim();
  remembered.set(checkout, { from, to, base: request.base });
  const summary = await new BranchworkClient(checkout).inspect<CompareSummary>({
    op: 'unique', mode: 'summary', from, ref: to
  });
  if (!summary.leftCount && !summary.rightCount) return null;
  return { kind: 'commits' as const, summary, from: comparisonLabel(from), to: comparisonLabel(to) };
}

/**
 * Resolves both revisions and returns the diff tab for the first changed file,
 * or null when they don't differ. Comparisons open as diff tabs, not in a dialog.
 */
export async function loadComparison(checkout: string, request: ComparisonRequest): Promise<CommitDiffEntry | null> {
  const from = request.from.trim();
  const to = request.to.trim();
  remembered.set(checkout, { from, to, base: request.base });
  const result = await new BranchworkClient(checkout).compare({ from, to, mode: 'files', filePage: 0, base: request.base }) as
    unknown as { to: string; base: string; files: ChangedFile[] };
  const first = result.files[0];
  if (!first) return null;
  return {
    id: result.to,
    base: result.base,
    file: first.path,
    oldPath: first.oldPath,
    labels: [request.base === 'merge-base' ? `Merge base ${comparisonLabel(result.base)}` : comparisonLabel(from), comparisonLabel(to)],
  };
}
