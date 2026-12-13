import { readSetting, readStoredSetting, saveSetting, writeStoredSetting } from './storage';
export type RowDensity = 'compact' | 'standard' | 'relaxed';
export const logRowHeights = { compact: 22, standard: 26, relaxed: 32 };
export type DiffLayout = 'auto' | 'split' | 'unified';
export const logColumnLabels = { author: 'Author', date: 'Date', hash: 'SHA' } as const;
export type LogColumn = keyof typeof logColumnLabels;
const defaultColumnOrder = Object.keys(logColumnLabels) as LogColumn[];
export type LayoutView = 'history' | 'changes';
export type LayoutPreset = 'Review' | 'Commit' | 'History' | 'Compact';

interface WorkspaceLayout {
  rowDensity: RowDensity;
  diffLayout: DiffLayout;
  drawerCollapsed: boolean;
  paneWidths: Record<string, number>;
  logColumns: Record<LogColumn, boolean>;
  logColumnOrder: LogColumn[];
}
interface SavedLayout {
  settings: WorkspaceLayout;
  view?: LayoutView;
}

interface NamedLayout extends SavedLayout { name: string }
interface LayoutEdit { id: string; name: string; layout?: NamedLayout }

const defaultLayout: WorkspaceLayout = {
  rowDensity: 'standard',
  diffLayout: 'auto',
  drawerCollapsed: false,
  paneWidths: {},
  logColumns: { author: true, date: true, hash: true },
  logColumnOrder: defaultColumnOrder,
};
const presets: Record<LayoutPreset, SavedLayout> = {
  Review: { view: 'history', settings: {
    ...defaultLayout, rowDensity: 'relaxed', diffLayout: 'split', drawerCollapsed: true,
    paneWidths: { 'commit-details': 300 },
  } },
  Commit: { view: 'changes', settings: {
    ...defaultLayout, diffLayout: 'unified', drawerCollapsed: true, paneWidths: { changes: 360 },
  } },
  History: { view: 'history', settings: defaultLayout },
  Compact: { settings: {
    ...defaultLayout, rowDensity: 'compact', diffLayout: 'unified', drawerCollapsed: true,
    logColumns: { author: false, date: true, hash: false },
  } },
};
const customLayoutsKey = 'branchwork.custom-layouts';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function normalizeLayout(value: unknown): WorkspaceLayout {
  const { rowDensity, diffLayout, drawerCollapsed, paneWidths, logColumns, logColumnOrder } = record(value);
  const widths = Object.entries(record(paneWidths)).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0,
  );
  const { author, date, hash } = record(logColumns);
  const order = Array.isArray(logColumnOrder)
    ? defaultColumnOrder.filter(column => logColumnOrder.includes(column))
      .sort((a, b) => logColumnOrder.indexOf(a) - logColumnOrder.indexOf(b))
    : [];
  return {
    rowDensity: rowDensity === 'compact' || rowDensity === 'relaxed' ? rowDensity : defaultLayout.rowDensity,
    diffLayout: diffLayout === 'split' || diffLayout === 'unified' ? diffLayout : defaultLayout.diffLayout,
    drawerCollapsed: typeof drawerCollapsed === 'boolean' ? drawerCollapsed : defaultLayout.drawerCollapsed,
    paneWidths: Object.fromEntries(widths),
    logColumns: { author: author !== false, date: date !== false, hash: hash !== false },
    logColumnOrder: [...new Set([...order, ...defaultColumnOrder])],
  };
}

function readCustomLayouts(raw = readSetting(customLayoutsKey)): Record<string, NamedLayout[]> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw ?? '{}'); }
  catch { return {}; }
  return Object.fromEntries(Object.entries(record(parsed)).flatMap(([id, value]) => {
    // Older releases stored a single unnamed layout for each checkout.
    const entries = Array.isArray(value) ? value : [{ ...record(value), name: 'Custom' }];
    const layouts = entries.flatMap<NamedLayout>(entry => {
      const { name, settings, view } = record(entry);
      if (typeof name !== 'string' || !name.trim() || !settings
        || typeof settings !== 'object' || Array.isArray(settings)) return [];
      return [{ name: name.trim(), settings: normalizeLayout(settings),
        view: view === 'history' || view === 'changes' ? view : undefined }];
    });
    const unique = [...new Map(layouts.map(layout => [layout.name, layout])).values()];
    return unique.length ? [[id, unique]] : [];
  }));
}

function read<T>(key: string, fallback: T, session = false): T {
  try { return JSON.parse(readSetting(key, session) ?? 'null') ?? fallback; }
  catch { return fallback; }
}
function write(key: string, value: unknown, session = false) {
  saveSetting(key, JSON.stringify(value), session);
}

class Preferences {
  private defaults = $state(normalizeLayout({
    rowDensity: read('branchwork.row-spacing', defaultLayout.rowDensity),
    diffLayout: read('branchwork.diff-layout', defaultLayout.diffLayout),
    drawerCollapsed: read('branchwork.drawer-collapsed', defaultLayout.drawerCollapsed),
    paneWidths: read('branchwork.pane-widths', defaultLayout.paneWidths),
  }));
  private layoutCheckout = $state('');
  private activeLayouts = $state<Record<string, WorkspaceLayout>>({});
  private customLayouts = $state(readCustomLayouts());
  get hasActiveLayout() { return Object.hasOwn(this.activeLayouts, this.layoutCheckout); }
  private get layout() { return this.layoutFor(this.layoutCheckout); }
  get rowDensity() { return this.layout.rowDensity; }
  set rowDensity(value: RowDensity) { this.layout.rowDensity = value; }
  get diffLayout() { return this.layout.diffLayout; }
  get drawerCollapsed() { return this.layout.drawerCollapsed; }
  set drawerCollapsed(value: boolean) { this.layout.drawerCollapsed = value; }
  get paneWidths(): Readonly<Record<string, number>> { return this.layout.paneWidths; }
  get logColumns(): Readonly<Record<LogColumn, boolean>> { return this.layout.logColumns; }

  get logColumnOrder(): readonly LogColumn[] { return this.layout.logColumnOrder; }
  setLogColumnVisible(column: LogColumn, visible: boolean) {
    this.editLayout(this.layoutCheckout, { logColumns: { ...this.logColumns, [column]: visible } });
  }
  moveLogColumn(column: LogColumn, target: LogColumn) {
    if (column === target) return;
    const order = [...this.logColumnOrder];
    const to = order.indexOf(target);
    order.splice(order.indexOf(column), 1);
    order.splice(to, 0, column);
    this.editLayout(this.layoutCheckout, { logColumnOrder: order });
  }

  checkoutState = $state<Record<string, unknown>>(record(read('branchwork.checkout-state', {}, true)));
  pinnedBranches = $state<string[]>(read('branchwork.pinned-branches', []));
  recentBranches = $state<string[]>(read('branchwork.recent-branches', []));
  drafts = $state<Record<string, string>>(Object.fromEntries(
    Object.entries(record(read('branchwork.commit-drafts', {}, true)))
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  ));
  setDensity(value: RowDensity) {
    this.rowDensity = value;
    if (!this.hasActiveLayout) write('branchwork.row-spacing', value);
  }
  setDiffLayout(value: DiffLayout) {
    this.layout.diffLayout = value;
    if (!this.hasActiveLayout) write('branchwork.diff-layout', value);
  }
  setDrawerCollapsed(value: boolean) {
    this.drawerCollapsed = value;
    if (!this.hasActiveLayout) write('branchwork.drawer-collapsed', value);
  }
  setPaneWidth(name: string, value: number) {
    if (!Number.isFinite(value) || value <= 0) return;
    this.layout.paneWidths = { ...this.paneWidths, [name]: value };
    if (!this.hasActiveLayout) write('branchwork.pane-widths', this.paneWidths);
  }
  resetPaneWidth(name: string) {
    if (!Object.hasOwn(this.paneWidths, name)) return;
    const widths = { ...this.paneWidths };
    delete widths[name];
    this.layout.paneWidths = widths;
    if (!this.hasActiveLayout) write('branchwork.pane-widths', widths);
  }
  setLayoutCheckout(id: string) { this.layoutCheckout = id; }
  editLayout(id: string, settings: Partial<WorkspaceLayout>) {
    this.activeLayouts = {
      ...this.activeLayouts,
      [id]: normalizeLayout({ ...this.layoutFor(id), ...settings }),
    };
  }
  applyLayoutPreset(id: string, preset: LayoutPreset) {
    const { settings, view } = presets[preset];
    this.editLayout(id, settings);
    return view;
  }
  customLayoutNames(id: string): string[] { return this.savedLayouts(id).map(layout => layout.name); }
  private savedLayouts(id: string) { return Object.hasOwn(this.customLayouts, id) ? this.customLayouts[id] : []; }
  private layoutFor(id: string) {
    return Object.hasOwn(this.activeLayouts, id) ? this.activeLayouts[id] : this.defaults;
  }
  // Replay only this window's unsaved edits. A stale snapshot would overwrite
  // layouts saved or deleted in another checkout while this window was open.
  private pendingLayouts: LayoutEdit[] = [];
  private updateSavedLayouts(id: string, name: string, layout?: NamedLayout) {
    const raw = readStoredSetting(customLayoutsKey);
    const next = raw === undefined ? { ...this.customLayouts } : readCustomLayouts(raw);
    const apply = (edit: LayoutEdit) => {
      const current = Object.hasOwn(next, edit.id) ? next[edit.id] : [];
      const other = current.filter(item => item.name !== edit.name);
      next[edit.id] = edit.layout ? [...other, edit.layout] : other;
    };
    if (raw !== undefined) this.pendingLayouts.forEach(apply);
    if (layout && Object.hasOwn(next, id) && next[id].some(item => item.name === name)) {
      this.customLayouts = next;
      return 'duplicate';
    }
    const change = { id, name, layout };
    apply(change);
    this.customLayouts = next;
    if (raw === undefined || !writeStoredSetting(customLayoutsKey, JSON.stringify(next))) {
      this.pendingLayouts.push(change);
      return 'temporary';
    }
    this.pendingLayouts = [];
    return 'saved';
  }
  saveCustomLayout(id: string, name: string, view?: LayoutView, drawerCollapsed = this.layoutFor(id).drawerCollapsed) {
    name = name.trim();
    if (!name) return 'invalid';
    return this.updateSavedLayouts(id, name, {
      name, settings: normalizeLayout({ ...this.layoutFor(id), drawerCollapsed }), view,
    });
  }
  loadCustomLayout(id: string, name: string) {
    const layout = this.savedLayouts(id).find(layout => layout.name === name);
    if (!layout) return;
    this.editLayout(id, layout.settings);
    return layout.view;
  }
  deleteCustomLayout(id: string, name: string) {
    return this.updateSavedLayouts(id, name);
  }
  resetLayout(id: string) { delete this.activeLayouts[id]; }
  branchPreferences(id: string) {
    return read<{ favorites?: string[]; grouped?: boolean }>('branchwork.branches.' + id, {});
  }
  saveBranchPreferences(id: string, { favorites, grouped }: { favorites: string[]; grouped: boolean }) {
    write('branchwork.branches.' + id, { favorites, grouped });
  }
  rememberCheckout(id: string, value: unknown) {
    const previous = this.checkoutState[id];
    const merged = previous && typeof previous === 'object' && value && typeof value === 'object'
      ? { ...previous, ...value as Record<string, unknown> }
      : value;
    this.checkoutState = { ...this.checkoutState, [id]: merged };
    write('branchwork.checkout-state', this.checkoutState, true);
  }
  // Keep a pre-upgrade draft and cursor on the first branch we see. Subsequent
  // branches use their full ref, so advancing a branch doesn't hide its draft.
  rememberBranch(id: string, branch: string, currentRef?: string) {
    const { draftRef } = record(this.checkoutState[id]);
    this.rememberCheckout(id, { branch, lastDraftRef: currentRef, draftRef: typeof draftRef === 'string' ? draftRef : currentRef || undefined });
  }
  draftKey(id: string, currentRef?: string) {
    const { draftRef, lastDraftRef } = record(this.checkoutState[id]);
    const ref = currentRef ?? lastDraftRef;
    return typeof ref !== 'string' || ref === draftRef || (ref && typeof draftRef !== 'string')
      ? id : JSON.stringify([id, ref]);
  }
  renameBranchDraft(id: string, from: string, to: string) {
    const source = this.draftKey(id, from);
    const destination = this.draftKey(id, to);
    if (source === destination) return;
    // The destination name might have belonged to a deleted branch earlier
    // in this session. Keep its text and selection recoverable under the old name.
    const drafts = { ...this.drafts, [destination]: this.drafts[source] ?? '', [source]: this.drafts[destination] ?? '' };
    const before = record(this.checkoutState[source]);
    const after = record(this.checkoutState[destination]);
    const state = {
      ...this.checkoutState,
      [source]: { ...before, draftCursor: after.draftCursor },
      [destination]: { ...after, draftCursor: before.draftCursor },
    };
    this.drafts = drafts;
    this.checkoutState = state;
    write('branchwork.commit-drafts', drafts, true);
    write('branchwork.checkout-state', state, true);
  }
  setDraft(id: string, value: string) {
    this.drafts = { ...this.drafts, [id]: value };
    write('branchwork.commit-drafts', this.drafts, true);
  }
}
export const preferences = new Preferences();
