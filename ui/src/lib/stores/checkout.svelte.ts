import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { BranchworkClient, type CheckoutRevision } from '../api/client';
import type { ActionSnapshot, BranchTarget, ChangedFile, CommitRow, HistoryPageResponse, RepoStatus, TransferProgress } from '../types/git';
import { workspaceStore } from './workspace.svelte';
import { toasts } from './toast.svelte';
import { preferences } from './preferences.svelte';
import { pruneConflictDrafts } from './conflictDrafts';

class CheckoutStore {
  id = $state('');
  status = $state<RepoStatus | null>(null);
  repository = $derived(workspaceStore.repositoryIdentity(this.id, this.status));
  get repositoryLabel() { return this.repository.label; }
  get draftKey() { return preferences.draftKey(this.id, this.status?.currentRef); }
  get stashUnavailable() {
    if (this.error || !this.status) return 'Repository unavailable';
    if (this.action?.operation || this.status.operation) return 'Finish the current operation first';
    if (this.busy || this.progress?.state === 'active') return 'Another Git operation is running';
    if (!this.status.head) return 'Create the first commit before stashing';
    return this.status.changedCount ? '' : 'No local changes to stash';
  }
  action = $state<ActionSnapshot | null>(null);
  history = $state<HistoryPageResponse | null>(null);
  historyLoading = $state(false);
  historyError = $state('');
  historyPage = $state(1);
  private historyScope: Record<string, string> = {};
  private historyCursors = new Map<number, string | null>([[1, null]]);
  get historyCursor() { return this.historyCursors.get(this.historyPage) ?? undefined; }
  branches = $state<string[]>([]);
  branchesByCommit = $derived.by(() => {
    const tips = new Map<string, BranchTarget[]>();
    for (const branch of this.action?.branches ?? []) {
      const group = tips.get(branch.oid) ?? [];
      group.push(branch);
      tips.set(branch.oid, group);
    }
    return tips;
  });
  localBranches = $derived(this.action?.branches?.filter(target => target.kind === 'local').map(target => target.branch) ?? []);
  branchesByName = $derived(new Map(this.branches.map(name => [name, name])));
  branchesByRef = $derived(new Map(this.localBranches.map(name => [`refs/heads/${name}`, name])));
  tipsByCommit = $state(new Map<string, string[]>());
  activeCommit = $state<CommitRow | null>(null);
  changedFiles = $state<ChangedFile[]>([]);
  activePatch = $state('');
  patchLoading = $state(false);
  patchError = $state('');
  private stagingCheckouts = new SvelteSet<string>();
  get staging() { return this.stagingCheckouts.has(this.id); }
  private stagingResults = new SvelteMap<string, { paths: string[]; revision: CheckoutRevision }>();
  private get undoStage() { return this.stagingResults.get(this.id); }
  get undoStagingPaths() { return this.canUndoStaging ? this.undoStage?.paths : undefined; }
  get canUndoStaging() {
    const revision = this.undoStage?.revision;
    return !!revision && !!this.status && revision.tree === this.status.tree &&
      revision.head === this.status.head && revision.currentRef === this.status.currentRef &&
      !this.action?.operation && !this.busy;
  }
  activePatchToken = $state('');
  selectedFile = $state<string>('');
  selectedArea = $state<'unstaged' | 'staged'>('unstaged');
  blockedSwitch = $state<{ source: string; branch: string; ref: string; oid: string }>();
  private committing = new SvelteSet<string>();
  busy = $derived(this.committing.has(this.id));
  private commitResults = new SvelteMap<string, { id: string; currentRef: string | null; previousTip?: string; toastId?: number }>();
  get lastCommit() {
    const result = this.commitResults.get(this.id);
    return result && result.id === this.status?.head && result.currentRef === this.status.currentRef ? result : undefined;
  }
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
    this.blockedSwitch = undefined;
    this.patchError = '';
    this.patchLoading = false;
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
  // Local checks never contact a remote. Leave the list and scroll position alone
  // while a file is being saved or a newer request has superseded this one.
  async checkLocalChanges() {
    if (this.loading || this.busy || this.staging || this.patchLoading || !this.id || this.progress) return;
    if (this.error) return this.refresh();
    const { client, status, refreshRequest } = this;
    try {
      const next = await client.getStatus();
      if (client !== this.client || refreshRequest !== this.refreshRequest || this.busy || this.staging) return;
      if (JSON.stringify(next) !== JSON.stringify(status)) {
        await this.refresh();
        if (client === this.client && next.head !== status?.head && this.history && !this.historyLoading) {
          await this.loadHistory(undefined, this.historyPage, undefined, {
            commitId: this.activeCommit?.id, cursor: this.historyCursor,
          });
        }
      } else if (this.selectedFile) {
        await this.reloadPatch();
      }
    } catch {
      // Use the normal refresh path for visible error and retry handling.
      if (client === this.client && refreshRequest === this.refreshRequest) await this.refresh();
    }
  }

  async refresh(includeHistory = false) {
    const client = this.client;
    const request = ++this.refreshRequest;
    const recovering = !!this.error;
    this.loading = true;
    try {
      const [status, action] = await Promise.all([client.getStatus(), client.getActionState()]);
      if (client !== this.client || request !== this.refreshRequest) return;
      if ((action.head !== undefined && action.head !== status.head) ||
          (action.currentRef !== undefined && action.currentRef !== status.currentRef)) {
        throw new Error('The checkout changed while loading. Refresh to review its current state.');
      }
      this.status = status;
      if (this.blockedSwitch && this.blockedSwitch.source !== status.currentRef) this.blockedSwitch = undefined;
      const result = this.commitResults.get(this.id);
      if (result && !this.lastCommit) {
        if (result.toastId) toasts.dismiss(result.toastId);
        this.commitResults.delete(this.id);
      }
      this.action = action;
      if (!this.canUndoStaging) this.stagingResults.delete(this.id);
      pruneConflictDrafts(this.id, action);
      // Use the same ref snapshot for the sidebar and the Log filter.
      this.branches = [...(action.localBranches ?? []), ...(action.remoteBranches ?? [])];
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
        this.patchLoading = false;
        this.patchError = '';
      }
      preferences.rememberBranch(this.id, status.branch, status.currentRef);
      if (this.selectedFile) await this.reloadPatch();
      if (client !== this.client || request !== this.refreshRequest) return;
      this.error = '';
      if ((includeHistory || recovering) && (this.history || this.historyError) && !this.historyLoading) {
        await this.loadHistory(undefined, this.historyPage, undefined, {
          commitId: this.activeCommit?.id, cursor: this.historyCursor,
        });
      }
    } catch (error) {
      if (client !== this.client || request !== this.refreshRequest) return;
      this.error = error instanceof Error ? error.message : String(error);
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
  async refreshAfterRename(checkout: string, from: string, to: string) {
    if (checkout !== this.id) return;
    const client = this.client;
    await this.refresh();
    if (client !== this.client || !this.history) return;
    const scope = { ...this.historyScope };
    if (scope.branch === from) scope.branch = to;
    await this.loadHistory(scope, this.historyPage, undefined, { commitId: this.activeCommit?.id, cursor: this.historyCursor });
  }
  private sameHistoryScope(scope: Record<string, string>) {
    return Object.keys({ ...this.historyScope, ...scope }).every(key => (this.historyScope[key] ?? '') === (scope[key] ?? ''));
  }
  async loadHistory(scope?: Record<string, string>, page = 1, locate?: string,
    restore?: { commitId?: string | null; cursor?: string }): Promise<boolean | undefined> {
    this.cancelHistory();
    const requested = scope ?? this.historyScope;
    const newScope = !this.sameHistoryScope(requested);
    const cursor = restore?.cursor ?? (scope ? undefined : this.historyCursors.get(page));
    const job = this.readJob = this.client.readHistory({
      ...requested,
      q: locate ? undefined : requested.q,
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
      if (data.found === false) throw new Error(locate ? 'Commit not found in this history.' : 'History page not found.');
      // Commit the scope, cursors and selection together. An interrupted search
      // or failed jump must not relabel the existing results.
      this.historyScope = requested;
      if (scope || (page === 1 && !locate)) this.historyCursors = new Map([[1, null]]);
      this.history = data;
      this.historyPage = data.page === undefined ? page : data.page + 1;
      this.historyCursors.set(this.historyPage, data.cursor ?? cursor ?? null);
      if (data.nextCursor) this.historyCursors.set(this.historyPage + 1, data.nextCursor);
      if (data.previousCursor) this.historyCursors.set(this.historyPage - 1, data.previousCursor);
      const selection = locate ?? (restore ? restore.commitId : this.activeCommit?.id);
      const selected = data.rows.find(row => row.id.toLowerCase() === selection?.toLowerCase());
      this.activeCommit = selected ?? (locate || restore?.commitId !== undefined ? null : data.rows[0] ?? null);
      if (!selected && !locate && restore?.commitId && !this.historyScope.q?.trim() &&
        /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(restore.commitId)) {
        this.readJob = undefined;
        return this.loadHistory(undefined, page, restore.commitId);
      }
      if (selection && !selected && (locate || restore)) this.historyError = 'Commit not found in this history.';
      return true;
    } catch (error) {
      if (job !== this.readJob) return;
      const message = error instanceof Error ? error.message : String(error);
      if (restore?.cursor && message.includes('History changed.')) {
        this.readJob = undefined;
        // Text searches can only restart from the first page after a ref change.
        return this.loadHistory(requested, requested.q?.trim() ? 1 : page, locate, { commitId: restore.commitId });
      }
      if (newScope) {
        this.historyScope = requested;
        this.historyCursors = new Map([[1, null]]);
        this.historyPage = 1;
        this.history = null;
        this.activeCommit = null;
      }
      this.historyError = message;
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
  restoreHistorySelection(scope: Record<string, string>, page: number, id?: string | null) {
    if (!this.history || this.historyLoading || this.historyError || this.historyPage !== page ||
      !this.sameHistoryScope(scope)) return false;
    const selected = id && this.history.rows.find(row => row.id === id);
    if (id && !selected) return false;
    this.activeCommit = selected || (id === undefined ? this.history.rows[0] : null) || null;
    return true;
  }
  selectCommit(commit: CommitRow) { this.activeCommit = commit; }
  async selectFile(path: string, area: 'unstaged' | 'staged' = 'unstaged') {
    this.selectedFile = path;
    this.selectedArea = area;
    this.activePatch = '';
    this.activePatchToken = '';
    this.patchError = '';
    preferences.rememberCheckout(this.id, { diff: { file: path, area } });
    if (!path) {
      this.patchRequest++;
      this.patchLoading = false;
      return;
    }
    await this.reloadPatch();
  }
  private async reloadPatch() {
    const { client, selectedFile: path, selectedArea: area } = this;
    const request = ++this.patchRequest;
    const current = () => client === this.client && request === this.patchRequest &&
      path === this.selectedFile && area === this.selectedArea;
    this.patchLoading = !this.activePatchToken;
    try {
      const snapshot = await client.getWorktreeSnapshot(path, area);
      if (!current()) return;
      this.patchError = '';
      this.activePatch = snapshot.text;
      this.activePatchToken = snapshot.token;
    } catch (error) {
      if (!current()) return;
      this.activePatch = this.activePatchToken = '';
      this.patchError = error instanceof Error ? error.message : String(error);
    } finally {
      if (current()) this.patchLoading = false;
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
  stage(path: string) { return this.changeIndex([path], false, true); }
  unstage(path: string) { return this.changeIndex([path], true, true); }
  stageBatch(paths: string[], staged: boolean) { return this.changeIndex(paths, staged, false); }

  async undoStaging() {
    const entry = this.undoStage;
    if (!entry || !this.canUndoStaging) throw new Error('The index changed. Review staged files again.');
    await this.stageBatch(entry.paths, true);
  }

  operationLabel(origin: RepoStatus) {
    const label = workspaceStore.repositoryLabel(origin.repo, origin.root);
    // A newly opened namesake may still be loading into the switcher.
    const ambiguous = label === this.status?.repo && origin.root && origin.root !== this.status.root;
    return `${ambiguous ? origin.root : label} · ${origin.branch}`;
  }

  private async writeIndex(write: () => Promise<void>) {
    const { id, status } = this;
    if (this.staging || this.busy) throw new Error('Wait for the current action to finish.');
    this.stagingCheckouts.add(id);
    try {
      await write();
    } catch (cause) {
      if (this.id === id) await this.refresh();
      if (this.id !== id && status) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`${this.operationLabel(status)} — ${reason}`);
      }
      throw cause;
    } finally { this.stagingCheckouts.delete(id); }
  }

  private async changeIndex(paths: string[], staged: boolean, single: boolean) {
    const { id, client, status, selectedFile: file, selectedArea, activePatchToken } = this;
    if (!status?.tree || status.currentRef === undefined || status.head === undefined) {
      throw new Error('The checkout is still loading.');
    }
    const { tree, head, currentRef } = status;
    const area = staged ? 'staged' : 'unstaged';
    const displayed = selectedArea === area && paths.includes(file);
    if (displayed && !activePatchToken) throw new Error('Wait for the file preview or refresh before continuing.');
    const reviewed = displayed ? { file, snapshot: activePatchToken } : undefined;
    // Only whole files without existing staged edits can be undone by unstaging.
    const reversible = !staged && paths.every(path => !status.staged?.includes(path));
    return this.writeIndex(async () => {
      let result: { tree?: string };
      if (single) {
        const path = paths[0];
        const token = reviewed?.snapshot ?? (await client.getWorktreeSnapshot(path, area)).token;
        if (client !== this.client) return;
        result = staged ? await client.unstageFile(path, tree, token)
          : await client.stageFile(path, tree, token, { head, currentRef });
      } else {
        result = await client.stageBatch({ tree, head, currentRef }, paths, staged, reviewed);
      }
      if (reversible && result.tree) {
        this.stagingResults.set(id, { paths: [...paths], revision: { tree: result.tree, head, currentRef } });
      } else {
        this.stagingResults.delete(id);
      }
      if (this.id === id) await this.refreshAfterFileMutation(this.client, single ? paths[0] : file);
      if (!single || this.id !== id) {
        toasts.notify(`${staged ? 'Unstaged' : 'Staged'} ${paths.length} ${paths.length === 1 ? 'file' : 'files'}.`,
          'success', this.id !== id ? this.operationLabel(status) : undefined);
      }
    });
  }
  async switchBranch(name: string) {
    const client = this.client;
    const branch = this.action?.branches?.find(target => target.kind === 'local' && target.branch === name);
    const status = this.status;
    if (!branch || status?.head === undefined || status.currentRef === undefined) {
      throw new Error('Refresh the checkout before switching branches.');
    }
    if (this.blockedSwitch?.ref !== branch.ref) this.blockedSwitch = undefined;
    try {
      await client.runAction('switch', { ref: branch.ref, oid: branch.oid, head: status.head, currentRef: status.currentRef }, '');
    } catch (cause) {
      if (client === this.client) {
        await this.refresh();
        if (client === this.client && this.status?.currentRef === status.currentRef && this.status.head === status.head &&
          this.status.changedCount && status.currentRef !== branch.ref &&
          this.action?.branches?.some(item => item.ref === branch.ref && item.oid === branch.oid)) {
          this.blockedSwitch = { source: status.currentRef, branch: name, ref: branch.ref, oid: branch.oid };
        }
      }
      throw cause;
    }
    if (client !== this.client) return;
    this.blockedSwitch = undefined;
    await this.refresh();
    if (client === this.client) await this.loadHistory();
  }
  stageHunk(hunk: number) { return this.changePatch(hunk, 'unstaged'); }
  unstageHunk(hunk: number) { return this.changePatch(hunk, 'staged'); }
  stageLines(hunk: number, lines: number[]) { return this.changePatch(hunk, this.selectedArea, lines); }

  private async changePatch(hunk: number, area: 'staged' | 'unstaged', lines?: number[]) {
    const { id, client, selectedFile: path, activePatchToken: token, status } = this;
    if (!path || !token || area !== this.selectedArea || !status?.tree) return;
    const tree = status.tree;
    const staged = area === 'staged';
    return this.writeIndex(async () => {
      if (lines) await client.stageLines(path, hunk, lines, tree, token, staged);
      else if (staged) await client.unstageHunk(path, hunk, tree, token);
      else await client.stageHunk(path, hunk, token);
      if (id === this.id) await this.refreshChangedPatch(this.client, path, area, token);
      const subject = lines ? `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}` : 'Hunk';
      toasts.notify(`${subject} ${staged ? 'unstaged' : 'staged'}.`, 'success',
        id !== this.id ? this.operationLabel(status) : undefined);
    });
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
    // refresh already reloaded a surviving selection. Follow a file that
    // moved to the other group only if the user hasn't moved on.
    if (this.patchRequest !== request + 1 || this.selectedFile) return;
    const remaining = this.changedFiles.find(file => !file.conflicts && file.path === path);
    if (remaining) await this.selectFile(path, remaining.staged ? 'staged' : 'unstaged');
  }
  async commit(message: string, showingResult: () => boolean, review?: { checkout: string; revision: CheckoutRevision; mode: '1' | 'message' }) {
    const { id, client, status } = this;
    if (!status?.tree || status.currentRef === undefined || status.head === undefined) throw new Error('The checkout is still loading.');
    if (this.busy || this.staging || this.action?.operation) throw new Error('Finish the current operation before committing.');
    if (review && review.checkout !== id) throw new Error('The checkout changed. Review the commit again.');
    const revision = review?.revision ?? { tree: status.tree, currentRef: status.currentRef, head: status.head };
    const draftKey = this.draftKey;
    this.committing.add(id);
    try {
      const result = await client.commit(message, revision, review?.mode);
      if (!review && preferences.drafts[draftKey] === message) preferences.setDraft(draftKey, '');
      const receipt = { ...result, previousTip: review?.revision.head };
      this.commitResults.set(id, receipt);
      // A return to the same checkout creates a fresh client while the hook is running.
      if (this.id === id) {
        const current = this.client;
        await this.refreshAfterFileMutation(current, this.selectedFile);
        if (current === this.client) await this.loadHistory();
      }
      // The composer already announces the result when still visible. A refresh
      // can also retire it if another write has moved the tip in the meantime.
      if (this.lastCommit === receipt && showingResult()) {
        toasts.dismissSuccess();
      } else if (this.commitResults.get(id) === receipt) {
        const toastId = toasts.notify(review ? 'Latest commit amended.' : 'Commit created.', 'success',
          this.operationLabel(status));
        this.commitResults.set(id, { ...receipt, toastId });
      }
      return result;
    } catch (cause) {
      if (this.id === id) await this.refresh();
      throw cause;
    } finally { this.committing.delete(id); }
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
