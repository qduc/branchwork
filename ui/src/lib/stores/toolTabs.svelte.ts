import type { CompareCommitPage, CompareSummary, LineInspectionTarget } from '../types/git';

/**
 * Tabs beside the diff tabs for browsing that isn't a two-sided diff: a revision tree,
 * line inspection, a conflict, or the stash list. They live for the session only, because
 * each shows live Git state that would be stale if restored later.
 */
export type ToolTab =
  | { kind: 'working'; id: string; label: string }
  | { kind: 'commits'; summary: CompareSummary; from: string; to: string }
  | { kind: 'tree'; ref: string }
  | { kind: 'lines'; target: LineInspectionTarget }
  | { kind: 'conflict'; file: string }
  | { kind: 'stash'; id?: string };
type ReviewSide = {
  offsets: number[];
  commit?: CompareCommitPage['rows'][number];
  parent?: string;
  filePage: number;
  path?: string;
};

export type ReviewPosition = { scope: string; direction: 'left' | 'right'; left: ReviewSide; right: ReviewSide };

// Only keep navigation choices for the lifetime of this tab. Remounts read
// fresh Git data, and closing the tab releases its place even on history replay.
export class ToolPosition {
  tree?: { revision: string; path: string; query: string; appliedQuery: string; cursors: (string | null)[];
    page: number; selectedPath: string; preview: boolean; scrollTop: number; selection?: [number, number] };
  lines?: { start?: number; end?: number; mode?: 'blame' | 'line-history' };
  stash?: { query: string; id?: string; slot?: string; path?: string; source?: string };
  review?: ReviewPosition;
}
export type ToolTabEntry = ToolTab & { key: string; position: ToolPosition };

export function toolTabKey(tab: ToolTab): string {
  switch (tab.kind) {
    case 'working': return `working:${tab.id}`;
    case 'commits': return `commits:${JSON.stringify([tab.from, tab.to, tab.summary.from, tab.summary.to,
      tab.summary.leftCount, tab.summary.rightCount])}`;
    case 'tree': return `tree:${tab.ref}`;
    case 'lines': return `lines:${JSON.stringify([tab.target.ref, tab.target.path, tab.target.start, tab.target.end])}`;
    case 'conflict': return `conflict:${tab.file}`;
    // One stash tab; opening another stash selects it there.
    case 'stash': return 'stash';
  }
}

export function toolTabTitle(tab: ToolTab): string {
  switch (tab.kind) {
    case 'working': return `${tab.label} → Working tree`;
    case 'commits': return `${tab.from} ↔ ${tab.to}`;
    case 'tree': return `Files at ${/^[\da-f]{40,64}$/i.test(tab.ref) ? tab.ref.slice(0, 7) : tab.ref}`;
    case 'lines': return `${tab.target.path.slice(tab.target.path.lastIndexOf('/') + 1)}:${tab.target.start}`;
    case 'conflict': return `Conflict · ${tab.file.slice(tab.file.lastIndexOf('/') + 1)}`;
    case 'stash': return 'Stashes';
  }
}

class ToolTabs {
  private state = $state<Record<string, { tabs: ToolTabEntry[]; active: string | null }>>({});

  tabs(checkout: string): ToolTabEntry[] { return this.state[checkout]?.tabs ?? []; }

  active(checkout: string): ToolTabEntry | null {
    const entry = this.state[checkout];
    return entry?.tabs.find(tab => tab.key === entry.active) ?? null;
  }

  resume(checkout: string, tab: ToolTab) {
    const existing = this.tabs(checkout).find(entry => entry.key === toolTabKey(tab));
    if (existing && (tab.kind !== 'stash' || (existing.kind === 'stash' && existing.id === tab.id))) {
      this.activate(checkout, existing.key);
    } else this.open(checkout, tab);
  }

  open(checkout: string, tab: ToolTab) {
    const key = toolTabKey(tab);
    const tabs = this.tabs(checkout);
    const index = tabs.findIndex(existing => existing.key === key);
    // Explicitly opening a stash from the sidebar must honor that target.
    const position = (tab.kind !== 'stash' && tabs[index]?.position) || new ToolPosition();
    const next = { ...tab, key, position } as ToolTabEntry;
    this.state[checkout] = {
      tabs: index === -1 ? [...tabs, next] : tabs.map((existing, i) => i === index ? next : existing),
      active: key,
    };
  }

  activate(checkout: string, key: string | null) {
    const entry = this.state[checkout];
    if (entry) entry.active = key && entry.tabs.some(tab => tab.key === key) ? key : null;
  }

  /** Removes a tab. Closing the active one selects its neighbour; returns the active tool tab. */
  close(checkout: string, key: string): ToolTabEntry | null {
    const entry = this.state[checkout];
    if (!entry) return null;
    const index = entry.tabs.findIndex(tab => tab.key === key);
    if (index === -1) return this.active(checkout);
    const tabs = entry.tabs.filter(tab => tab.key !== key);
    const wasActive = entry.active === key;
    const active = wasActive ? (tabs[index] ?? tabs[index - 1])?.key ?? null : entry.active;
    this.state[checkout] = { tabs, active };
    return this.active(checkout);
  }
}

export const toolTabs = new ToolTabs();
