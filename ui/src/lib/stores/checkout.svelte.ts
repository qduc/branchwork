import { BranchworkClient, type CheckoutRevision } from '../api/client';
import type { ActionSnapshot, ChangedFile, CommitRow, HistoryPageResponse, RepoStatus, TransferProgress } from '../types/git';
import { toasts } from './toast.svelte';
import { preferences } from './preferences.svelte';

class CheckoutStore {
  id = $state('');
  status = $state<RepoStatus | null>(null);
  action = $state<ActionSnapshot | null>(null);
  history = $state<HistoryPageResponse | null>(null);
  historyLoading = $state(false);
  historyError = $state('');
  historyPage = $state(1);
  private historyScope: Record<string, unknown> = {};
  private historyCursors = new Map<number, string | null>([[1, null]]);
  branches = $state<string[]>([]);
  localBranches = $derived(this.action?.branches?.filter(target => target.kind === 'local').map(target => target.branch) ?? []);
  branchesByName = $derived(new Map(this.branches.map(name => [name, name])));
  branchesByRef = $derived(new Map(this.localBranches.map(name => [`refs/heads/${name}`, name])));
  tipsByCommit = $state(new Map<string, string[]>());
  activeCommit = $state<CommitRow | null>(null);
  changedFiles = $state<ChangedFile[]>([]);
  activePatch = $state('');
  activePatchToken = $state('');
  selectedFile = $state<string>('');
  selectedArea = $state<'unstaged' | 'staged'>('unstaged');
  busy = $state(false);
  lastCommit = $state<{ checkout: string; id: string; currentRef: string | null; previousTip?: string }>();
  loading = $state(false);
  error = $state('');
  progress = $state<TransferProgress | null>(null);
  private client = new BranchworkClient();
  private readJob?: ReturnType<BranchworkClient['readHistory']>;
  private poll?: number;
  private networkRequest?: symbol;
  private progressRequest = 0;
  private refreshRequest = 0;
  private patchRequest = 0;

  configure(id: string) {
    if (id === this.id) return;
    this.cancelHistory();
    this.historyScope = {};
    this.historyCursors = new Map([[1, null]]);
    this.historyPage = 1;
    this.historyError = '';
    this.id = id;
    const client = this.client = new BranchworkClient(id);
    this.status = null;
    this.action = null;
    this.branches = [];
    this.history = null;
    this.activeCommit = null;
    this.changedFiles = [];
    this.selectedFile = '';
    this.selectedArea = 'unstaged';
    this.activePatch = '';
    this.activePatchToken = '';
    this.error = '';
    this.progress = null;
    this.networkRequest = undefined;
    void this.refreshNetworkProgress();
    void this.refresh().then(() => {
      if (client !== this.client || this.selectedFile) return;
      const saved = preferences.checkoutState[id] as { diff?: { file: string; area: 'unstaged' | 'staged' } } | undefined;
      if (saved?.diff && this.changedFiles.some(file => !file.conflicts && file.path === saved.diff?.file && file.staged === (saved.diff.area === 'staged'))) {
        void this.selectFile(saved.diff.file, saved.diff.area);
      }
    });
  }
  async refresh() {
    const client = this.client;
    const request = ++this.refreshRequest;
    this.loading = true;
    this.error = '';
    try {
      const [status, action, branches] = await Promise.all([
        client.getStatus(), client.getActionState().catch(() => null), client.getBranches().catch(() => [])
      ]);
      if (client !== this.client || request !== this.refreshRequest) return;
      this.status = status;
      this.action = action;
      this.branches = branches;
      const conflicts = new Set(action?.conflicts ?? []);
      const untracked = new Set(status.untracked ?? []);
      this.changedFiles = [
        ...Array.from(conflicts, path => ({ path, status: 'U', conflicts: true, staged: false })),
        ...(status.unstaged ?? []).map((path, index) => ({ path, status: status.unstagedCodes?.[index] ?? 'M', staged: false }))
          .filter(({ path }) => !conflicts.has(path) && !untracked.has(path)),
        ...(status.staged ?? []).map((path, index) => ({ path, status: status.stagedCodes?.[index] ?? 'M', staged: true }))
          .filter(({ path }) => !conflicts.has(path)),
        ...Array.from(untracked, path => ({ path, status: '??', untracked: true, staged: false }))
      ];
      if (this.selectedFile && !this.changedFiles.some(file => !file.conflicts && file.path === this.selectedFile && file.staged === (this.selectedArea === 'staged'))) {
        ++this.patchRequest;
        this.selectedFile = '';
        this.activePatch = '';
        this.activePatchToken = '';
      }
      preferences.rememberCheckout(this.id, { branch: status.branch, scroll: 0 });
    } catch (error) {
      if (client !== this.client || request !== this.refreshRequest) return;
      this.error = error instanceof Error ? error.message : String(error);
      toasts.notifyError(error);
    } finally {
      if (client === this.client && request === this.refreshRequest) this.loading = false;
    }
  }
  async refreshAfterOperation(checkout: string, history = false) {
    if (checkout !== this.id) return;
    const client = this.client;
    await this.refresh();
    if (history && this.client === client) await this.loadHistory();
  }
  async loadHistory(scope?: Record<string, unknown>, page = 1, locate?: string) {
    this.cancelHistory();
    if (scope || (page === 1 && !locate)) {
      this.historyScope = scope ?? this.historyScope;
      this.historyCursors = new Map([[1, null]]);
    }
    const cursor = this.historyCursors.get(page);
    const job = this.readJob = this.client.readHistory({
      ...this.historyScope,
      q: locate ? undefined : this.historyScope.q,
      cursor: locate ? undefined : cursor,
      page: !locate && page > 1 && !cursor ? page : undefined,
      locate
    });
    this.historyLoading = true;
    this.historyError = '';
    try {
      const response = await job.run;
      if (!response.ok) throw new Error((await response.text()) || response.statusText);
      const data = await response.json() as HistoryPageResponse | { found: false };
      if (job !== this.readJob) return;
      if (data.found === false) {
        this.historyError = locate ? 'Commit not found in this history.' : 'History page not found.';
        return;
      }
      this.history = data;
      this.historyPage = data.page === undefined ? page : data.page + 1;
      this.historyCursors.set(this.historyPage, data.cursor ?? cursor ?? null);
      if (data.nextCursor) this.historyCursors.set(this.historyPage + 1, data.nextCursor);
      if (data.previousCursor) this.historyCursors.set(this.historyPage - 1, data.previousCursor);
      const selection = locate ?? this.activeCommit?.id;
      this.activeCommit = data.rows.find(row => row.id.toLowerCase() === selection?.toLowerCase()) ?? data.rows[0] ?? null;
    } catch (error) {
      if (job === this.readJob) this.historyError = error instanceof Error ? error.message : String(error);
    } finally {
      if (job === this.readJob) {
        this.readJob = undefined;
        this.historyLoading = false;
      }
    }
  }
  cancelHistory() {
    this.readJob?.cancel();
    this.readJob = undefined;
    this.historyLoading = false;
  }
  selectCommit(commit: CommitRow) { this.activeCommit = commit; }
  async selectFile(path: string, area: 'unstaged' | 'staged' = 'unstaged') {
    const client = this.client;
    const request = ++this.patchRequest;
    this.selectedFile = path;
    this.selectedArea = area;
    this.activePatch = '';
    this.activePatchToken = '';
    preferences.rememberCheckout(this.id, { diff: { file: path, area } });
    try {
      const snapshot = await client.getWorktreeSnapshot(path, area);
      if (client !== this.client || request !== this.patchRequest) return;
      this.activePatch = snapshot.text;
      this.activePatchToken = snapshot.token;
    }
    catch (error) {
      if (client === this.client && request === this.patchRequest) toasts.notifyError(error);
    }
  }
  async trackNetworkProgress<T>(checkout: string | undefined, request: Promise<T>): Promise<T> {
    if (checkout !== this.id) return request;
    const operation = this.networkRequest = Symbol();
    void this.refreshNetworkProgress();
    try {
      return await request;
    } finally {
      if (this.networkRequest === operation) {
        this.networkRequest = undefined;
        void this.refreshNetworkProgress();
      }
    }
  }
  private async refreshNetworkProgress() {
    const client = this.client;
    const request = ++this.progressRequest;
    if (this.poll) window.clearTimeout(this.poll);
    const progress = await client.networkProgress().catch(() => null);
    if (client !== this.client || request !== this.progressRequest) return;
    this.progress = progress?.state === 'active' ? progress : null;
    if (this.networkRequest || this.progress) {
      this.poll = window.setTimeout(() => void this.refreshNetworkProgress(), 1200);
    }
  }
  async stage(path: string) {
    const client = this.client;
    const tree = this.status?.tree;
    if (!tree) return;
    const snapshot = await client.getWorktreeSnapshot(path, 'unstaged');
    if (client !== this.client) return;
    await client.stageFile(path, tree, snapshot.token);
    await this.refreshAfterFileMutation(client, path);
  }
  async switchBranch(name: string) {
    const client = this.client;
    const branch = this.action?.branches?.find(target => target.kind === 'local' && target.branch === name);
    const status = this.status;
    if (!branch || !status) throw new Error('Refresh the checkout before switching branches.');
    if (status.head && status.currentRef !== undefined) {
      try {
        await client.runAction('switch', { ref: branch.ref, oid: branch.oid, head: status.head, currentRef: status.currentRef }, '');
      } catch (cause) {
        if (client === this.client) await this.refresh();
        throw cause;
      }
    } else {
      await client.switchBranch(name);
    }
    if (client !== this.client) return;
    await this.refresh();
    if (client === this.client) await this.loadHistory();
  }
  async unstage(path: string) {
    const client = this.client;
    const tree = this.status?.tree;
    if (!tree) return;
    const snapshot = await client.getWorktreeSnapshot(path, 'staged');
    if (client !== this.client) return;
    await client.unstageFile(path, tree, snapshot.token);
    await this.refreshAfterFileMutation(client, path);
  }
  async stageBatch(paths: string[], staged: boolean) {
    const { client, status } = this;
    if (!status?.tree || status.currentRef === undefined || status.head === undefined) {
      throw new Error('The checkout is still loading.');
    }
    await client.stageBatch({ tree: status.tree, head: status.head, currentRef: status.currentRef }, paths, staged);
    if (this.client !== client) return;
    await this.refreshAfterFileMutation(client, this.selectedFile);
    toasts.notify(`${staged ? 'Unstaged' : 'Staged'} ${paths.length} ${paths.length === 1 ? 'file' : 'files'}.`, 'success');
  }
  async stageHunk(hunk: number) {
    const { client, selectedFile: path, selectedArea, activePatchToken: token } = this;
    if (!path || !token || selectedArea !== 'unstaged') return;
    await client.stageHunk(path, hunk, token);
    await this.refreshChangedPatch(client, path, selectedArea, token);
    toasts.notify('Hunk staged.', 'success');
  }
  async unstageHunk(hunk: number) {
    const { client, selectedFile: path, selectedArea, activePatchToken: token, status } = this;
    if (!path || !token || selectedArea !== 'staged' || !status?.tree) return;
    await client.unstageHunk(path, hunk, status.tree, token);
    await this.refreshChangedPatch(client, path, selectedArea, token);
    toasts.notify('Hunk unstaged.', 'success');
  }
  async stageLines(hunk: number, lines: number[]) {
    const { client, selectedFile: path, selectedArea, activePatchToken: token, status } = this;
    if (!path || !token || !status?.tree) return;
    const staged = selectedArea === 'staged';
    await client.stageLines(path, hunk, lines, status.tree, token, staged);
    await this.refreshChangedPatch(client, path, selectedArea, token);
    toasts.notify(`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} ${staged ? 'unstaged' : 'staged'}.`, 'success');
  }
  async refreshAfterDiscard(checkout: string, paths: string[]) {
    if (this.id !== checkout) return;
    if (this.selectedArea === 'unstaged' && paths.includes(this.selectedFile)) {
      await this.refreshChangedPatch(this.client, this.selectedFile, this.selectedArea, this.activePatchToken);
    } else {
      await this.refresh();
    }
  }
  private async refreshAfterFileMutation(client: BranchworkClient, path: string) {
    if (this.client !== client) return;
    if (path && this.selectedFile === path) {
      await this.refreshChangedPatch(client, path, this.selectedArea, this.activePatchToken);
    } else {
      await this.refresh();
    }
  }
  private async refreshChangedPatch(client: BranchworkClient, path: string, area: 'staged' | 'unstaged', token: string) {
    if (this.client !== client) return;
    const isOriginalPatch = () =>
      this.selectedFile === path && this.selectedArea === area && this.activePatchToken === token;
    const request = isOriginalPatch() ? this.patchRequest : undefined;
    await this.refresh();
    if (this.client !== client || request === undefined) return;
    const stillSelected = this.patchRequest === request && isOriginalPatch();
    const clearedByRefresh = this.patchRequest === request + 1 && !this.selectedFile;
    if (!stillSelected && !clearedByRefresh) return;
    const staged = area === 'staged';
    const remaining = this.changedFiles.find(file => !file.conflicts && file.path === path && file.staged === staged) ??
      this.changedFiles.find(file => !file.conflicts && file.path === path);
    if (remaining) await this.selectFile(path, remaining.staged ? 'staged' : 'unstaged');
  }
  async commit(message: string, review?: { checkout: string; revision: CheckoutRevision; mode: '1' | 'message' }) {
    const { id, client, status } = this;
    if (!status?.tree || status.currentRef === undefined || status.head === undefined) throw new Error('The checkout is still loading.');
    if (this.busy || this.action?.operation) throw new Error('Finish the current operation before committing.');
    if (review && review.checkout !== id) throw new Error('The checkout changed. Review the commit again.');
    const revision = review?.revision ?? { tree: status.tree, currentRef: status.currentRef, head: status.head };
    this.busy = true;
    try {
      const result = await client.commit(message, revision, review?.mode);
      if (!review && preferences.drafts[id] === message) preferences.setDraft(id, '');
      if (client === this.client) {
        this.lastCommit = { checkout: id, ...result, previousTip: review?.revision.head };
        await this.refreshAfterFileMutation(client, this.selectedFile);
        if (client === this.client) await this.loadHistory();
      }
      toasts.notify(review ? 'Latest commit amended.' : 'Commit created.', 'success');
      return result;
    } finally { this.busy = false; }
  }
  dispose() {
    this.cancelHistory();
    this.id = '';
    this.client = new BranchworkClient();
    this.networkRequest = undefined;
    this.progressRequest++;
    if (this.poll) window.clearTimeout(this.poll);
  }
}
export const checkoutStore = new CheckoutStore();
