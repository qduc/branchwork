export type RowDensity = 'compact' | 'standard' | 'relaxed';
export type DiffLayout = 'auto' | 'split' | 'unified';

function read<T>(key: string, fallback: T, session = false): T {
  try { return JSON.parse((session ? sessionStorage : localStorage).getItem(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}
function write(key: string, value: unknown, session = false) {
  const storage = session ? sessionStorage : localStorage;
  const next = JSON.stringify(value);
  if (storage.getItem(key) !== next) storage.setItem(key, next);
}

class Preferences {
  rowDensity = $state<RowDensity>(read('branchwork.row-spacing', 'standard'));
  diffLayout = $state<DiffLayout>(read('branchwork.diff-layout', 'auto'));
  drawerCollapsed = $state<boolean>(read('branchwork.drawer-collapsed', false));
  paneWidths = $state<Record<string, number>>(read('branchwork.pane-widths', {}));
  checkoutState = $state<Record<string, unknown>>(read('branchwork.checkout-state', {}, true));
  pinnedBranches = $state<string[]>(read('branchwork.pinned-branches', []));
  recentBranches = $state<string[]>(read('branchwork.recent-branches', []));
  drafts = $state<Record<string, string>>(read('branchwork.commit-drafts', {}, true));
  setDensity(value: RowDensity) { this.rowDensity = value; write('branchwork.row-spacing', value); }
  setDiffLayout(value: DiffLayout) { this.diffLayout = value; write('branchwork.diff-layout', value); }
  setDrawerCollapsed(value: boolean) { this.drawerCollapsed = value; write('branchwork.drawer-collapsed', value); }
  setPaneWidth(name: string, value: number) { this.paneWidths = { ...this.paneWidths, [name]: value }; write('branchwork.pane-widths', this.paneWidths); }
  rememberCheckout(id: string, value: unknown) {
    const previous = this.checkoutState[id];
    const merged = previous && typeof previous === 'object' && value && typeof value === 'object'
      ? { ...previous, ...value as Record<string, unknown> }
      : value;
    this.checkoutState = { ...this.checkoutState, [id]: merged };
    write('branchwork.checkout-state', this.checkoutState, true);
  }
  setDraft(id: string, value: string) {
    this.drafts = { ...this.drafts, [id]: value };
    write('branchwork.commit-drafts', this.drafts, true);
  }
}
export const preferences = new Preferences();
