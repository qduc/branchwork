import { BranchworkClient } from '../api/client';
import type { WorkspaceEntry } from '../types/git';

class WorkspaceStore {
  repos = $state<WorkspaceEntry[]>([]);
  loading = $state(true);
  checking = $state(false);
  error = $state('');
  canAdd = $state(false);
  query = $state('');
  status = $state('');
  attentionOnly = $state(false);
  private client = new BranchworkClient();
  private revision = 0;
  private queue: Array<{ id: string; revision: number }> = [];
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
    this.queue = [];
    this.loading = true;
    this.error = '';
    try {
      const response = await this.client.workspace({ summary: '0', cached: force ? '0' : '1' });
      if (revision !== this.revision) return;
      this.repos = response.repos;
      this.canAdd = response.canAdd;
      this.queue = response.repos.map(({ id }) => ({ id, revision }));
      this.pump();
    } catch (error) {
      if (revision === this.revision) this.showError(error);
    } finally {
      if (revision === this.revision) this.loading = false;
    }
  }
  private pump() {
    while (this.active < 4 && this.queue.length) {
      const { id, revision } = this.queue.shift()!;
      this.active++;
      this.client.workspaceSummary(id)
        .then(summary => {
          if (revision !== this.revision) return;
          const repo = this.repos.find(entry => entry.id === id);
          if (repo) Object.assign(repo, summary, { summaryError: undefined });
        })
        .catch(error => {
          if (revision !== this.revision) return;
          const repo = this.repos.find(entry => entry.id === id);
          if (repo) repo.summaryError = error instanceof Error ? error.message : String(error);
        })
        .finally(() => { this.active--; this.pump(); });
    }
    this.checking = this.active > 0 || this.queue.length > 0;
  }
  private showError(error: unknown) {
    this.error = error instanceof Error ? error.message : String(error);
  }
  async action(op: string, path = '', extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const result = await this.client.workspaceAction(op, path, extra);
    if (op !== 'discover') await this.load();
    return result;
  }
  async forget(id: string) {
    this.error = '';
    try {
      await this.client.workspaceAction('remove', '', { id });
      if (localStorage.getItem('branchwork.last-checkout') === JSON.stringify(id)) {
        localStorage.removeItem('branchwork.last-checkout');
      }
      await this.load();
    } catch (error) {
      this.showError(error);
    }
  }
}
export const workspaceStore = new WorkspaceStore();
