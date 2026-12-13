import { isNative, rememberNativeCheckout } from '../api/transport';
import { preferences } from './preferences.svelte';
import type { LogState } from './historySession';
import type { CommitDiffEntry, DiffReviewFile } from './diffTabs.svelte';

const checkoutViews = ['history', 'changes', 'recovery', 'outgoing', 'incoming', 'remotes', 'worktrees', 'backups'] as const;
export type CheckoutView = typeof checkoutViews[number];
export type Route = { page: 'workspace' } | { page: 'checkout'; checkoutId: string; initialView?: CheckoutView };

type HistoryDestination = { checkoutId: string; log: LogState } |
  { checkoutId: string; commitId: string; branch?: string; keepScope?: boolean };
type DiffDestination = { checkoutId: string; entry: CommitDiffEntry; file: DiffReviewFile | null; returnIndex: number };

function initialRoute(): Route {
  const url = new URL(window.location.href);
  const view = checkoutViews.find(candidate => candidate === url.searchParams.get('view'));
  let id: string | null = null;
  try {
    if (isNative() && url.searchParams.get('overview') !== '1') {
      id = url.searchParams.get('repo');
      if (!id) {
        const saved: unknown = JSON.parse(localStorage.getItem('branchwork.last-checkout') ?? 'null');
        id = typeof saved === 'string' ? saved : null;
      }
    } else if (!isNative()) {
      const path = url.pathname.match(/^\/r\/([^/]+)\/?$/);
      id = path ? decodeURIComponent(path[1]) : null;
    }
  } catch {
    return { page: 'workspace' };
  }
  return id ? { page: 'checkout', checkoutId: id, initialView: view } : { page: 'workspace' };
}

function defaultView(checkoutId: string): CheckoutView {
  const saved = (preferences.checkoutState[checkoutId] as { view?: unknown } | undefined)?.view;
  return checkoutViews.find(view => view === saved) ?? 'history';
}

class Router {
  route = $state<Route>(initialRoute());
  historyDestination = $state.raw<HistoryDestination | null>(null);
  diffDestination = $state.raw<DiffDestination | null>(null);
  traversal = $state(0);
  historyRestoration = $state(0);
  private index = $state(0);
  private lastIndex = $state(0);
  private logEntries = new Map<number, HistoryDestination>();
  private diffEntries = new Map<number, DiffDestination>();
  private nativeSelection = Promise.resolve();

  constructor() {
    // The browser supplies traversal and keeps its own controls in sync. Only
    // entries created during this app session belong to our navigation stack.
    history.replaceState({ branchworkIndex: 0 }, '');
    window.addEventListener('popstate', event => {
      const index = event.state?.branchworkIndex;
      if (Number.isSafeInteger(index) && index >= 0 && index <= this.lastIndex) {
        this.index = index;
      } else {
        this.index = this.lastIndex = 0;
        this.logEntries.clear();
        this.diffEntries.clear();
        history.replaceState({ branchworkIndex: 0 }, '');
      }
      this.historyDestination = this.logEntries.get(this.index) ?? null;
      this.diffDestination = this.diffEntries.get(this.index) ?? null;
      this.traversal++;
      this.historyRestoration++;
      this.setRoute(initialRoute());
    });
  }

  get canBack() { return this.index > 0; }
  get canForward() { return this.index < this.lastIndex; }
  back() { if (this.canBack) history.back(); }
  forward() { if (this.canForward) history.forward(); }

  rememberLog(checkoutId: string, log: LogState) {
    if (this.route.page === 'checkout' && this.route.checkoutId === checkoutId &&
      (this.route.initialView ?? defaultView(checkoutId)) === 'history') {
      this.logEntries.set(this.index, { checkoutId, log });
    }
  }

  navigate(route: Route, destination?: HistoryDestination, replay = false, diff?: DiffDestination) {
    if (!destination && !diff && route.page === this.route.page && (route.page === 'workspace' ||
      (this.route.page === 'checkout' && this.route.checkoutId === route.checkoutId &&
        (this.route.initialView ?? defaultView(route.checkoutId)) === route.initialView))) return;
    const previous = this.route;
    if (previous.page === 'checkout' && !previous.initialView) {
      const { checkoutId } = previous;
      history.replaceState({ branchworkIndex: this.index }, '', this.url({ ...previous, initialView: defaultView(checkoutId) }));
    }
    for (let index = this.index + 1; index <= this.lastIndex; index++) {
      this.logEntries.delete(index);
      this.diffEntries.delete(index);
    }
    this.lastIndex = ++this.index;
    history.pushState({ branchworkIndex: this.index }, '', this.url(route));
    if (destination) this.logEntries.set(this.index, destination);
    if (diff) this.diffEntries.set(this.index, diff);
    this.historyDestination = replay ? destination ?? null : null;
    this.diffDestination = diff ?? null;
    if (replay) this.historyRestoration++;
    this.setRoute(route);
  }

  private url(route: Route) {
    if (route.page === 'workspace') return isNative() ? '/index.html?overview=1' : '/';
    const path = isNative() ? '/index.html' : `/r/${encodeURIComponent(route.checkoutId)}/`;
    const params = new URLSearchParams(isNative() ? { repo: route.checkoutId } : {});
    if (route.initialView) params.set('view', route.initialView);
    return params.size ? `${path}?${params}` : path;
  }

  private setRoute(route: Route) {
    const previous = this.route;
    this.route = route;
    const id = route.page === 'checkout' ? route.checkoutId : null;
    const previousId = previous.page === 'checkout' ? previous.checkoutId : null;
    if (id === previousId) return;
    if (id) localStorage.setItem('branchwork.last-checkout', JSON.stringify(id));
    if (isNative()) {
      this.nativeSelection = this.nativeSelection
        .then(async () => { await rememberNativeCheckout(id); })
        .catch(() => undefined);
    }
  }
  workspace() { this.navigate({ page: 'workspace' }); }
  checkout(checkoutId: string, initialView = defaultView(checkoutId)) {
    this.navigate({ page: 'checkout', checkoutId, initialView });
  }
  showCommit(checkoutId: string, commitId: string, branch?: string, keepScope = false) {
    this.navigate({ page: 'checkout', checkoutId, initialView: 'history' }, { checkoutId, commitId, branch, keepScope }, true);
  }
  logSelection(checkoutId: string, log: LogState) {
    this.navigate({ page: 'checkout', checkoutId, initialView: 'history' }, { checkoutId, log });
  }
  recordDiff(checkoutId: string, entry: CommitDiffEntry, file: DiffReviewFile | null) {
    const route = this.route;
    if (route.page !== 'checkout' || route.checkoutId !== checkoutId) return;
    const current = this.diffEntries.get(this.index);
    if (current && current.entry.id === entry.id && current.entry.file === entry.file &&
      current.entry.parent === entry.parent && current.entry.oldPath === entry.oldPath && current.entry.base === entry.base &&
      current.file?.path === file?.path && current.file?.oldPath === file?.oldPath) return;
    const destination = { checkoutId, entry, file, returnIndex: current?.returnIndex ?? this.index };
    this.navigate({ ...route, initialView: route.initialView ?? defaultView(checkoutId) }, this.logEntries.get(this.index), false, destination);
  }
  returnFromDiff() {
    const diff = this.diffEntries.get(this.index);
    if (!diff) return false;
    history.go(diff.returnIndex - this.index);
    return true;
  }
}

export const router = new Router();
