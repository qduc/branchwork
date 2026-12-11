import { BranchworkClient } from '../api/client';
import type { WorkspaceEntry, WorkspaceResponse } from '../types/git';

class WorkspaceStore {
  repos = $state<WorkspaceEntry[]>([]);
  loading = $state(true);
  checking = $state(false);
  error = $state('');
  query = $state('');
  status = $state('');
  attentionOnly = $state(false);
  private client = new BranchworkClient();
  private revision = 0;
  private queue: WorkspaceEntry[] = [];
  private active = 0;
  get filtered() {
    const query = this.query.trim().toLocaleLowerCase();
    return this.repos.filter(repo => {
      if (query && !`${repo.name} ${repo.path} ${repo.branch ?? ''}`.toLocaleLowerCase().includes(query)) return false;
      if (this.attentionOnly && !this.needsAttention(repo)) return false;
      if (this.status === 'operation' && !repo.operation) return false;
      if (this.status === 'changed' && !repo.changed) return false;
      if (this.status === 'ahead' && !repo.ahead) return false;
      if (this.status === 'behind' && !repo.behind) return false;
      if (this.status === 'unavailable' && !repo.error && !repo.summaryError && repo.tracking !== 'unavailable') return false;
      return true;
    });
  }
  get attentionCount() { return this.repos.filter(repo => this.needsAttention(repo)).length; }
  needsAttention(repo: WorkspaceEntry) {
    return Boolean(repo.error || repo.summaryError || repo.operation || repo.changed || repo.ahead || repo.behind || repo.tracking === 'unavailable');
  }
  async load(force = false) {
    const revision = ++this.revision;
    this.loading = true;
    this.error = '';
    try {
      const response = await this.client.workspace({ summary: force ? '1' : '0' });
      if (revision !== this.revision) return;
      this.repos = response.repos;
      localStorage.setItem('branchwork.saved-repositories', JSON.stringify(response.repos.filter(repo => !repo.error)));
      this.queue = this.repos.filter(repo => !repo.error);
      this.pump(force);
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (revision === this.revision) this.loading = false;
    }
  }
  private pump(priority = false) {
    this.checking = this.active > 0 || this.queue.length > 0;
    if (!priority && this.queue.length > 12) this.active = Math.min(this.active, 3);
    while (this.active < 4 && this.queue.length) {
      const repo = priority ? this.queue.shift()! : this.queue.pop()!;
      this.active++;
      new BranchworkClient(repo.id).getStatus(true)
        .then(status => {
          if (this.repos.find(entry => entry.id === repo.id)) {
            Object.assign(repo, status, { changed: status.changedCount });
          }
        })
        .catch(error => { repo.summaryError = error instanceof Error ? error.message : String(error); })
        .finally(() => { this.active--; this.pump(); });
    }
    this.checking = this.active > 0 || this.queue.length > 0;
  }
  async action(op: string, path = '', extra: Record<string, unknown> = {}): Promise<Record<string, unknown> & WorkspaceResponse> {
    const result = await this.client.workspaceAction(op, path, extra) as Record<string, unknown> & WorkspaceResponse;
    await this.load(true);
    return { ...result, workspaceRepos: this.repos };
  }
  async forget(id: string) { await this.client.workspaceAction('forget', '', { id }); await this.load(true); }
}
export const workspaceStore = new WorkspaceStore();
