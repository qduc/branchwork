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
  configure(id: string) {
    if (id === this.id) return;
    this.readJob?.cancel();
    this.id = id;
    this.client = new BranchworkClient(id);
    this.status = null;
    this.history = null;
    this.activeCommit = null;
    this.changedFiles = [];
    this.activePatch = '';
    this.error = '';
    void this.refresh().then(() => {
      const saved = preferences.checkoutState[id] as { diff?: { file: string; area: 'unstaged' | 'staged' } } | undefined;
      if (saved?.diff && this.changedFiles.some(file => file.path === saved.diff?.file && file.staged === (saved.diff.area === 'staged'))) {
        void this.selectFile(saved.diff.file, saved.diff.area);
      }
    });
  }
  async refresh() {
    this.loading = true;
    this.error = '';
    try {
      const [status, action, branches] = await Promise.all([
        this.client.getStatus(), this.client.getActionState().catch(() => null), this.client.getBranches().catch(() => [])
      ]);
      this.status = status;
      this.action = action;
      this.branches = branches;
      this.changedFiles = [
        ...(status.unstaged ?? []).map(path => ({ path, status: status.unstagedCodes?.[path] ?? 'M' })),
        ...(status.staged ?? []).map(path => ({ path, status: status.stagedCodes?.[path] ?? 'M', staged: true })),
        ...(status.untracked ?? []).map(path => ({ path, status: '??', untracked: true }))
      ];
      if (this.selectedFile && !this.changedFiles.some(file => file.path === this.selectedFile)) {
        this.selectedFile = '';
        this.activePatch = '';
        this.activePatchToken = '';
      }
      preferences.rememberCheckout(this.id, { branch: status.branch, scroll: 0 });
    } catch (error) { this.error = error instanceof Error ? error.message : String(error); toasts.notifyError(error); }
    finally { this.loading = false; }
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
    this.selectedFile = path;
    this.selectedArea = area;
    preferences.rememberCheckout(this.id, { diff: { file: path, area } });
    try {
      const snapshot = await this.client.getWorktreeSnapshot(path, area);
      this.activePatch = snapshot.text;
      this.activePatchToken = snapshot.token;
    }
    catch (error) { this.activePatch = ''; this.activePatchToken = ''; toasts.notifyError(error); }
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
    if (!this.status?.tree) return;
    const snapshot = await this.client.getWorktreeSnapshot(path, 'unstaged');
    await this.client.stageFile(path, this.status.tree, snapshot.token);
    await this.refresh();
    if (this.selectedFile === path) {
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
    if (!this.status?.tree) return;
    const snapshot = await this.client.getWorktreeSnapshot(path, 'staged');
    await this.client.unstageFile(path, this.status.tree, snapshot.token);
    await this.refresh();
    if (this.selectedFile === path) {
      const area = this.changedFiles.some(file => file.path === path && file.staged) ? 'staged' : 'unstaged';
      await this.selectFile(path, area);
    }
  }
  async stageHunk(hunk: number) {
    if (!this.selectedFile || !this.activePatchToken) return;
    const selected = this.selectedFile;
    await this.client.stageHunk(this.selectedFile, hunk, this.activePatchToken);
    await this.refresh();
    const area = this.changedFiles.some(file => file.path === selected && !file.staged) ? 'unstaged' : 'staged';
    await this.selectFile(selected, area);
    toasts.notify('Hunk staged.', 'success');
  }
  async unstageHunk(hunk: number) {
    if (!this.selectedFile || !this.activePatchToken || !this.status?.tree) return;
    const selected = this.selectedFile;
    await this.client.unstageHunk(this.selectedFile, hunk, this.status.tree, this.activePatchToken);
    await this.refresh();
    const area = this.changedFiles.some(file => file.path === selected && file.staged) ? 'staged' : 'unstaged';
    await this.selectFile(selected, area);
    toasts.notify('Hunk unstaged.', 'success');
  }
  async stageLines(hunk: number, lines: number[]) {
    if (!this.selectedFile || !this.activePatchToken || !this.status?.tree) return;
    const staged = this.selectedArea === 'staged';
    const selected = this.selectedFile;
    await this.client.stageLines(this.selectedFile, hunk, lines, this.status.tree, this.activePatchToken, staged);
    await this.refresh();
    const sameAreaAvailable = this.changedFiles.some(file => file.path === selected && file.staged === staged);
    await this.selectFile(selected, sameAreaAvailable ? (staged ? 'staged' : 'unstaged') : (staged ? 'unstaged' : 'staged'));
    toasts.notify(`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} ${staged ? 'unstaged' : 'staged'}.`, 'success');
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
