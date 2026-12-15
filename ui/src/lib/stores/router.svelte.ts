import { readSetting, saveSetting } from './storage';
import { isNative, rememberNativeCheckout } from '../api/transport';
import { preferences } from './preferences.svelte';
import { workspaceStore } from './workspace.svelte';
import { savedLog, type LogState } from './historySession';
import { activeDiff, diffTabKey, getDiffReviewFile, hideDiffTabs, type CommitDiffEntry, type DiffReviewFile } from './diffTabs.svelte';
import { toolTabKey, toolTabs, type ToolTab } from './toolTabs.svelte';

const checkoutViews = ['history', 'changes', 'recovery', 'outgoing', 'incoming', 'remotes', 'worktrees', 'backups'] as const;
export type CheckoutView = typeof checkoutViews[number];
export type Route = { page: 'workspace' } | { page: 'checkout'; checkoutId: string; initialView?: CheckoutView; upstreamRef?: string };

type HistoryDestination = { checkoutId: string; log: LogState } |
  { checkoutId: string; commitId: string; branch?: string; keepScope?: boolean };
type EditorLocation = { entry: CommitDiffEntry; file: DiffReviewFile | null } | { tool: ToolTab };
type EditorDestination = EditorLocation & { checkoutId: string; returnIndex: number };

function initialRoute(): Route {
  const url = new URL(window.location.href);
  const view = checkoutViews.find(candidate => candidate === url.searchParams.get('view'));
  let id: string | null = null;
  try {
    if (isNative() && url.searchParams.get('overview') !== '1') {
      id = url.searchParams.get('repo');
      if (!id) {
        const saved: unknown = JSON.parse(readSetting('branchwork.last-checkout') ?? 'null');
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

export function defaultView(checkoutId: string): CheckoutView {
  const saved = (preferences.checkoutState[checkoutId] as { view?: unknown } | undefined)?.view;
  return checkoutViews.find(view => view === saved) ?? 'history';
}

class Router {
  route = $state<Route>(initialRoute());
  historyDestination = $state.raw<HistoryDestination | null>(null);
  editorDestination = $state.raw<EditorDestination | null>(null);
  traversal = $state(0);
  historyRestoration = $state(0);
  private index = $state(0);
  private lastIndex = $state(0);
  private logEntries = new Map<number, HistoryDestination>();
  private editorEntries = new Map<number, EditorDestination>();
  private nativeSelection = Promise.resolve();

  constructor() {
    // The browser supplies traversal and keeps its own controls in sync. Only
    // entries created during this app session belong to our navigation stack.
    history.replaceState({ branchworkIndex: 0 }, '');
    const startup = this.route;
    if (isNative() && startup.page === 'checkout') {
      void workspaceStore.checkStartup(startup.checkoutId).then(valid => {
        if (valid || this.route !== startup) return;
        this.replaceWithWorkspace();
      });
    }
    window.addEventListener('popstate', event => {
      const previous = this.index;
      const index = event.state?.branchworkIndex;
      if (Number.isSafeInteger(index) && index >= 0 && index <= this.lastIndex) {
        this.index = index;
      } else {
        this.index = this.lastIndex = 0;
        this.logEntries.clear();
        this.editorEntries.clear();
        history.replaceState({ branchworkIndex: 0 }, '');
      }
      const route = initialRoute();
      const editor = this.editorEntries.get(this.index);
      // A staged or externally resolved conflict is no longer an editor target.
      const retired = editor && 'tool' in editor && editor.tool.kind === 'conflict' &&
        !toolTabs.tabs(editor.checkoutId).some(tab => tab.key === toolTabKey(editor.tool));
      if (route.page === 'checkout' && (workspaceStore.unavailable(route.checkoutId) || retired)) {
        // Traverse past unavailable targets in either direction.
        if (this.index < previous && this.canBack) return history.back();
        if (this.index > previous && this.canForward) return history.forward();
        if (workspaceStore.unavailable(route.checkoutId)) return this.replaceWithWorkspace();
        this.editorEntries.delete(this.index);
      }
      this.historyDestination = this.logEntries.get(this.index) ?? null;
      this.editorDestination = this.editorEntries.get(this.index) ?? null;
      this.traversal++;
      this.historyRestoration++;
      this.setRoute(route);
    });
  }

  private replaceWithWorkspace() {
    const target: Route = { page: 'workspace' };
    this.logEntries.delete(this.index);
    this.editorEntries.delete(this.index);
    this.historyDestination = null;
    this.editorDestination = null;
    history.replaceState({ branchworkIndex: this.index }, '', this.url(target));
    this.setRoute(target);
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

  navigate(route: Route, destination?: HistoryDestination, replay = false, editor?: EditorDestination) {
    if (!destination && !editor && route.page === this.route.page && (route.page === 'workspace' ||
      (this.route.page === 'checkout' && this.route.checkoutId === route.checkoutId &&
        (this.route.initialView ?? defaultView(route.checkoutId)) === route.initialView))) return;
    const previous = this.route;
    if (previous.page === 'checkout' && !previous.initialView) {
      const { checkoutId } = previous;
      history.replaceState({ branchworkIndex: this.index }, '', this.url({ ...previous, initialView: defaultView(checkoutId) }));
    }
    for (let index = this.index + 1; index <= this.lastIndex; index++) {
      this.logEntries.delete(index);
      this.editorEntries.delete(index);
    }
    this.lastIndex = ++this.index;
    history.pushState({ branchworkIndex: this.index }, '', this.url(route));
    if (destination) this.logEntries.set(this.index, destination);
    if (editor) this.editorEntries.set(this.index, editor);
    this.historyDestination = replay ? destination ?? null : null;
    this.editorDestination = editor ?? null;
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
    if (!id && previousId && !workspaceStore.unavailable(previousId)) workspaceStore.returnTo = previousId;
    if (id) saveSetting('branchwork.last-checkout', JSON.stringify(id));
    if (isNative()) {
      this.nativeSelection = this.nativeSelection
        .then(async () => { await rememberNativeCheckout(id); })
        .catch(() => undefined);
    }
  }
  workspace() { this.navigate({ page: 'workspace' }); }
  checkout(checkoutId: string, view?: CheckoutView) {
    const route = { page: 'checkout', checkoutId, initialView: view ?? defaultView(checkoutId) } as const;
    const tool = toolTabs.active(checkoutId);
    const entry = activeDiff(checkoutId);
    // The switcher resumes the checkout as we left it. An explicit command
    // like Open Local Changes should never land behind a saved editor.
    if (view) {
      if (tool) toolTabs.activate(checkoutId, null);
      if (entry) hideDiffTabs(checkoutId);
      return this.navigate(route);
    }
    if (this.route.page === 'checkout' && this.route.checkoutId === checkoutId) return;
    const location = tool ? { tool } : entry ? { entry, file: getDiffReviewFile(checkoutId, entry) } : null;
    this.navigate(route, undefined, false, location ? { ...location, checkoutId, returnIndex: this.index + 1 } : undefined);
  }
  showCommit(checkoutId: string, commitId: string, branch?: string, keepScope = false) {
    this.navigate({ page: 'checkout', checkoutId, initialView: 'history' }, { checkoutId, commitId, branch, keepScope }, true);
  }
  logSelection(checkoutId: string, log: LogState) {
    this.navigate({ page: 'checkout', checkoutId, initialView: 'history' }, { checkoutId, log });
  }
  renameLogBranch(checkoutId: string, from: string, to: string) {
    // A successful rename changes a filter's spelling, not its history,
    // including when the user goes Back to an earlier selection.
    function rename(log?: LogState) {
      if (log?.filters.branch === from) {
        log.filters = { ...log.filters, branch: to };
        log.cursor = undefined;
      }
    }
    rename(savedLog(checkoutId));
    for (const entry of this.logEntries.values()) {
      if (entry.checkoutId !== checkoutId) continue;
      if ('log' in entry) rename(entry.log);
      else if (entry.branch === from) entry.branch = to;
    }
    if (this.route.page === 'checkout' && this.route.checkoutId === checkoutId) {
      this.historyDestination = this.logEntries.get(this.index) ?? null;
      this.historyRestoration++;
    }
  }
  recordDiff(checkoutId: string, entry: CommitDiffEntry, file: DiffReviewFile | null) {
    const current = this.editorDestination;
    if (current && 'entry' in current && diffTabKey(current.entry) === diffTabKey(entry) &&
      current.file?.path === file?.path && current.file?.oldPath === file?.oldPath) return;
    this.recordEditor(checkoutId, { entry, file });
  }
  recordTool(checkoutId: string, tool: ToolTab) {
    const current = this.editorDestination;
    if (current && 'tool' in current && toolTabKey(current.tool) === toolTabKey(tool) &&
      (tool.kind !== 'stash' || (current.tool.kind === 'stash' && current.tool.id === tool.id))) return;
    this.recordEditor(checkoutId, { tool });
  }
  private recordEditor(checkoutId: string, location: EditorLocation) {
    const route = this.route;
    if (route.page !== 'checkout' || route.checkoutId !== checkoutId) return;
    const destination = { ...location, checkoutId, returnIndex: this.editorDestination?.returnIndex ?? this.index };
    this.navigate({ ...route, initialView: route.initialView ?? defaultView(checkoutId) }, this.logEntries.get(this.index), false, destination);
  }
  returnFromEditor() {
    const editor = this.editorDestination;
    if (!editor) return false;
    // A resumed checkout is its own return point. Escape must reveal it
    // without reloading the page or taking us back to another repository.
    this.editorEntries.delete(editor.returnIndex);
    if (editor.returnIndex === this.index) this.editorDestination = null;
    else history.go(editor.returnIndex - this.index);
    return true;
  }
}

export const router = new Router();
