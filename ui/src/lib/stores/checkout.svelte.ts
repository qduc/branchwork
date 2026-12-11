import { BranchworkClient } from '../api/client';
import type { ActionSnapshot, ChangedFile, CommitRow, HistoryPageResponse, RepoStatus, TransferProgress } from '../types/git';
import { toasts } from './toast.svelte';
import { preferences } from './preferences.svelte';

class CheckoutStore {
  id = $state('');
  status = $state<RepoStatus | null>(null);
  action = $state<ActionSnapshot | null>(null);
  history = $state<HistoryPageResponse | null>(null);
  branches = $state<string[]>([]);
  branchesByName = $derived(new Map(this.branches.map(name => [name, name])));
  branchesByRef = $derived(new Map(this.branches.map(name => [`refs/heads/${name}`, name])));
  tipsByCommit = $state(new Map<string, string[]>());
  activeCommit = $state<CommitRow | null>(null);
  changedFiles = $state<ChangedFile[]>([]);
  activePatch = $state('');
  activePatchToken = $state('');
  selectedFile = $state<string>('');
  selectedArea = $state<'unstaged' | 'staged'>('unstaged');
  busy = $state(false);
  loading = $state(false);
  error = $state('');
  progress = $state<TransferProgress | null>(null);
  private client = new BranchworkClient();
  private readJob?: ReturnType<BranchworkClient['readHistory']>;
  private poll?: number;
  private refreshRequest = 0;
  private patchRequest = 0;

  configure(id: string) {
    if (id === this.id) return;
    this.readJob?.cancel();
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
  async loadHistory(params: Record<string, unknown> = {}) {
    this.readJob?.cancel();
    this.readJob = this.client.readHistory(params);
    try {
      const response = await this.readJob.run;
      if (!response.ok) throw new Error((await response.text()) || response.statusText);
      const data = await response.json() as HistoryPageResponse;
      this.history = data;
      if (!this.activeCommit && data.rows[0]) this.activeCommit = data.rows[0];
    }
    catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) this.error = error instanceof Error ? error.message : String(error); }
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
  async refreshCurrentBranchSync() {
    try { this.progress = await this.client.networkProgress() as unknown as TransferProgress; }
    catch { this.progress = null; }
    this.scheduleProgress();
  }
  scheduleProgress() {
    if (this.poll) window.clearTimeout(this.poll);
    if (this.progress?.state === 'active' && !document.hidden) this.poll = window.setTimeout(() => void this.refreshCurrentBranchSync(), 1200);
  }
  async stage(path: string) {
    const client = this.client;
    const tree = this.status?.tree;
    if (!tree) return;
    const snapshot = await client.getWorktreeSnapshot(path, 'unstaged');
    if (client !== this.client) return;
    await client.stageFile(path, tree, snapshot.token);
    if (client !== this.client) return;
    const selected = this.selectedFile === path;
    await this.refresh();
    if (client === this.client && selected && (!this.selectedFile || this.selectedFile === path)) {
      const area = this.changedFiles.some(file => file.path === path && !file.staged) ? 'unstaged' : 'staged';
      await this.selectFile(path, area);
    }
  }
  async switchBranch(name: string) {
    await this.client.switchBranch(name, this.status?.tree);
    await this.refresh();
    await this.loadHistory();
  }
  async unstage(path: string) {
    const client = this.client;
    const tree = this.status?.tree;
    if (!tree) return;
    const snapshot = await client.getWorktreeSnapshot(path, 'staged');
    if (client !== this.client) return;
    await client.unstageFile(path, tree, snapshot.token);
    if (client !== this.client) return;
    const selected = this.selectedFile === path;
    await this.refresh();
    if (client === this.client && selected && (!this.selectedFile || this.selectedFile === path)) {
      const area = this.changedFiles.some(file => file.path === path && file.staged) ? 'staged' : 'unstaged';
      await this.selectFile(path, area);
    }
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
  async commit(message: string, amend?: '1' | 'message') {
    if (!this.status?.tree) throw new Error('The checkout is still loading.');
    const { tree, currentRef, head } = this.status;
    const result = await this.client.commit(message, { tree, currentRef, head }, amend);
    preferences.setDraft(this.id, '');
    await this.refresh();
    await this.loadHistory();
    toasts.notify('Commit created.', 'success');
    return result;
  }
  dispose() { this.readJob?.cancel(); if (this.poll) window.clearTimeout(this.poll); }
}
export const checkoutStore = new CheckoutStore();
