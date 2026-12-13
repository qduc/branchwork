import { sharedFolders } from '../sharedFolders';
import { readSetting, saveSetting } from './storage';
import { ApiError, BranchworkClient } from '../api/client';
import type { RepoStatus, WorkspaceEntry } from '../types/git';

export function matchesRepository(repo: WorkspaceEntry, query: string) {
  return !query || `${repo.name} ${repo.path} ${repo.branch ?? ''}`.toLocaleLowerCase().includes(query);
}

class WorkspaceStore {
  repos = $state<WorkspaceEntry[]>([]);
  repositoryIdentity(id: string, status?: RepoStatus | null) {
    const saved = this.repos.find(repo => repo.id === id);
    const name = status?.repo || saved?.name;
    const path = status?.root || saved?.path;
    return { name, path, label: name && this.repositoryLabel(name, path) };
  }
  repositoryLabel(name: string, path?: string) {
    if (!path) return name;
    // An open checkout may not be in the saved list yet.
    const shared = sharedFolders([...this.repos, { name, path }]).get(name);
    if (shared === undefined) return name;
    return shared.length > 1 ? '…' + path.slice(shared.length - 1) : path;
  }
  loading = $state(true);
  pending = $state<Record<string, boolean>>({});
  get checking() { return Object.keys(this.pending).length > 0; }
  error = $state('');
  canAdd = $state(false);
  query = $state('');
  status = $state('');
  attentionOnly = $state(false);
  order = $state<'saved' | 'name' | 'reverse'>('saved');
  returnTo = '';
  private client = new BranchworkClient();
  private removed = new Set<string>();
  unavailable(id: string) {
    return this.removed.has(id) || !!this.repos.find(repo => repo.id === id)?.error;
  }
  private clearSelection(id: string) {
    if (readSetting('branchwork.last-checkout') === JSON.stringify(id)) {
      saveSetting('branchwork.last-checkout', null);
    }
  }
  private markRemoved(id: string) {
    this.removed.add(id);
    if (this.returnTo === id) this.returnTo = '';
    this.clearSelection(id);
  }
  async checkStartup(id: string) {
    try { await this.client.workspace({ check: id }); }
    catch (cause) {
      if (cause instanceof ApiError && cause.status === 400) {
        this.clearSelection(id);
        return false;
      }
    }
    return true;
  }
  private revision = 0;
  private queue: Array<{ id: string; revision: number }> = [];
  private active = 0;
  get filtered() {
    const query = this.query.trim().toLocaleLowerCase();
    const repos = this.repos.filter(repo => {
      if (!matchesRepository(repo, query)) return false;
      if (this.attentionOnly && !this.needsAttention(repo)) return false;
      if (this.status === 'operation' && !repo.operation) return false;
      if (this.status === 'changed' && !repo.changed) return false;
      if (this.status === 'ahead' && !repo.ahead) return false;
      if (this.status === 'behind' && !repo.behind) return false;
      if (this.status === 'unavailable' && !repo.error && !repo.summaryError && repo.tracking !== 'unavailable') return false;
      return true;
    });
    if (this.order === 'saved') return repos;
    const direction = this.order === 'name' ? 1 : -1;
    return repos.sort((a, b) => direction * (a.name.localeCompare(b.name) || a.path.localeCompare(b.path)));
  }
  prioritize(value: string) {
    const query = value.trim().toLocaleLowerCase();
    if (!query || !this.queue.length) return;
    const ids = new Set(this.repos.filter(repo => matchesRepository(repo, query)).map(repo => repo.id));
    this.queue.sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)));
  }
  get attentionCount() { return this.repos.filter(repo => this.needsAttention(repo)).length; }
  needsAttention(repo: WorkspaceEntry) {
    return Boolean(repo.error || repo.summaryError || repo.operation || repo.changed || repo.ahead || repo.behind || repo.tracking === 'unavailable');
  }
  includeRepository(id: string) {
    const saved = this.repos.find(repo => repo.id === id);
    if (!saved || this.removed.has(id)) void this.refresh(false, id);
    else if (saved.error || saved.summaryError) this.retry(id);
  }
  load(force = false) {
    return this.refresh(force);
  }
  private async refresh(force: boolean, opened?: string) {
    const revision = ++this.revision;
    this.queue = [];
    this.loading = true;
    this.error = '';
    try {
      const response = await this.client.workspace({ summary: '0', cached: force ? '0' : '1' });
      if (revision !== this.revision) return;
      const previous = new Map(this.repos.map(repo => [repo.id, repo]));
      const registered = new Set(response.repos.map(repo => repo.id));
      for (const id of previous.keys()) if (!registered.has(id)) this.markRemoved(id);
      for (const id of registered) this.removed.delete(id);
      this.repos = response.repos.map(repo => !repo.checkedAt && previous.get(repo.id)?.checkedAt
        ? previous.get(repo.id)! : repo);
      this.canAdd = response.canAdd;
      // A native addition needs the new rows and any checks superseded by
      // this revision. Avoid another Git status for every saved checkout.
      this.queue = response.repos
        .filter(({ id }) => !opened || id === opened || !previous.has(id) || this.pending[id])
        .map(({ id }) => ({ id, revision }));
      this.pending = Object.fromEntries(this.queue.map(({ id }) => [id, true]));
      this.prioritize(this.query);
      this.pump();
    } catch (error) {
      if (revision === this.revision) { this.pending = {}; this.showError(error); }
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
        .finally(() => {
          if (revision === this.revision) delete this.pending[id];
          this.active--;
          this.pump();
        });
    }
  }
  retry(id: string) {
    if (this.pending[id] || this.loading) return;
    this.pending[id] = true;
    this.queue.unshift({ id, revision: this.revision });
    this.pump();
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
      this.markRemoved(id);
      await this.load();
    } catch (error) {
      this.showError(error);
    }
  }
}
export const workspaceStore = new WorkspaceStore();
