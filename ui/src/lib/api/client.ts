import type {
  ActionSnapshot, BackupListResponse, ConflictChoice, ConflictDetails, HistoryPageResponse, NetworkBranchState, NetworkReview, NetworkSettings,
  PagedFilesResponse, PatchPageResponse, RepoStatus, ResetPlan, RewriteInfo, StashEntry, StaleTrackingSnapshot, StashReview,
  TagItem, WorkspaceResponse, WorktreeEntry
} from '../types/git';
import { createCancellableReadJob, requestJson, transportFetch } from './transport';

const clientHeaders = { 'X-Client': 'workbench', 'Content-Type': 'text/plain;charset=UTF-8' };
const qs = (values: Record<string, unknown> = {}) => new URLSearchParams(
  Object.entries(values).filter(([key, value]) =>
    value !== undefined && value !== null && (value !== '' || key === 'head' || key === 'currentRef'))
    .map(([key, value]) => [key, String(value)])
).toString();

export class ApiError extends Error {}

export type CheckoutRevision = { tree: string; head: string; currentRef: string };
export type DiscardHunkSnapshot = CheckoutRevision & { file: string; hunk: number; snapshot: string };

function postBody(body: unknown): BodyInit | undefined {
  if (body === undefined || body === null) return undefined;
  return typeof body === 'string' ? body : JSON.stringify(body);
}

export class BranchworkClient {
  constructor(public readonly checkout?: string) {}
  private base(path: string, query: Record<string, unknown> = {}): string {
    const prefix = this.checkout ? `/r/${encodeURIComponent(this.checkout)}` : '';
    const suffix = qs(query);
    return `${prefix}/api/${path}${suffix ? `?${suffix}` : ''}`;
  }
  private get<T>(path: string, query: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    return requestJson<T>(this.base(path, query), { cache: 'no-store', signal });
  }
  private post<T>(path: string, query: Record<string, unknown> = {}, body?: unknown, signal?: AbortSignal): Promise<T> {
    return requestJson<T>(this.base(path, query), {
      method: 'POST', headers: clientHeaders, body: postBody(body), signal
    });
  }
  postPublic<T>(path: string, query: Record<string, unknown> = {}, body?: unknown) { return this.post<T>(path, query, body); }
  workspace(query: Record<string, unknown> = {}) { return requestJson<WorkspaceResponse>(`/api/workspace?${qs(query)}`, { cache: 'no-store' }); }
  workspaceAction(op: string, body?: unknown, extra: Record<string, unknown> = {}) {
    return requestJson<Record<string, unknown>>(`/api/workspace?${qs({ op, ...extra })}`, {
      method: 'POST', headers: clientHeaders, body: postBody(body)
    });
  }
  getStatus(summary = false) { return this.get<RepoStatus>('status', { summary: summary ? '1' : undefined }); }
  getActionState() { return this.get<ActionSnapshot>('action', { op: 'state' }); }
  getBranches() { return this.get<string[]>('branches'); }
  getHistory(params: Record<string, unknown>, signal?: AbortSignal) { return this.get<HistoryPageResponse>('history', params, signal); }
  readHistory(params: Record<string, unknown>) {
    return createCancellableReadJob(this.base('history/cancel'), (signal, requestId) =>
      transportFetch(this.base('history', { ...params, paged: '1', requestId }), { signal, cache: 'no-store' }));
  }
  readFileList(params: Record<string, unknown>) {
    return createCancellableReadJob(this.base('file-list/cancel'), (signal, requestId) =>
      transportFetch(this.base(params.commit ? 'files' : 'status', { ...params, requestId }), { signal, cache: 'no-store' }));
  }
  getCommitParents(id: string, details = false) { return this.get<{ parents: string[]; subjects: Record<string, string> }>('files', { id, mode: 'parents', details: details ? '1' : undefined }); }
  getCommitFiles(id: string, params: Record<string, unknown> = {}) { return this.get<PagedFilesResponse>('files', { id, filePage: '0', ...params }); }
  getCommitDiff(id: string, file: string, params: Record<string, unknown> = {}) { return this.getText('diff', { id, file, ...params }); }
  getWorktreePatch(file: string, area: string, params: Record<string, unknown> = {}) { return this.getText('patch', { file, area, ...params }); }
  getWorktreeSnapshot(file: string, area: string) { return this.get<{ text: string; token: string }>('patch', { file, area, mode: 'snapshot' }); }
  stageHunk(file: string, hunk: number, snapshot: string) { return this.post<{ ok: true }>('stage', { file, hunk, snapshot }, ''); }
  unstageHunk(file: string, hunk: number, tree: string, snapshot: string) {
    return this.post<{ ok: true }>('index', { op: 'unstage-hunk', file, hunk, tree, snapshot }, '');
  }
  stageLines(file: string, hunk: number, lines: number[], tree: string, snapshot: string, staged: boolean) {
    return this.post<{ ok: true }>('index', {
      op: staged ? 'unstage-lines' : 'stage-lines',
      file,
      hunk,
      lines: lines.join(','),
      tree,
      snapshot
    }, '');
  }
  mutateIndex(op: string, paths: string[], token?: string) { return this.post<{ ok: true }>('index', { op, token }, JSON.stringify(paths)); }
  stageFile(file: string, tree: string, snapshot: string) { return this.post<{ ok: true }>('index', { op: 'stage-file', file, tree, snapshot }, ''); }
  unstageFile(file: string, tree: string, snapshot: string) { return this.post<{ ok: true }>('index', { op: 'unstage-file', file, tree, snapshot }, ''); }
  commit(message: string, status: { tree?: string; currentRef?: string; head?: string }, amend?: '1' | 'message') {
    return this.post<Record<string, unknown>>('commit', { ...status, amend }, message);
  }
  previewAmend(status: { tree?: string; currentRef?: string; head?: string }) {
    return this.get<{ message: string; paths: string[]; count: number }>('commit', { amend: '1', ...status });
  }
  discardUnstaged(paths: string[], token: string) { return this.post('discard-unstaged', { token }, JSON.stringify(paths)); }
  discardReview(params: Record<string, unknown>): Promise<{token: string; files: Array<{path: string; restoreFrom: string; status: string}>; head?: string}>;
  discardReview(params: Record<string, unknown>, body: string): Promise<{token: string; files: Array<{path: string; restoreFrom: string; status: string}>; head?: string}>;
  discardReview(params: Record<string, unknown>, body?: string): Promise<unknown> {
    return body === undefined
      ? this.get('discard-unstaged', params)
      : this.post('discard-unstaged', params, body);
  }
  discardUnstagedFile(params: Record<string, unknown>) { return this.post('discard-unstaged', params, ''); }
  discardUnstagedFiles(params: Record<string, unknown>, body: string) { return this.post('discard-unstaged', { ...params, mode: 'apply' }, body); }
  reviewDiscardHunk(snapshot: DiscardHunkSnapshot) {
    return this.get<{ token: string; staged: boolean; head: string; header: string }>('discard-hunk', snapshot);
  }
  discardHunk(snapshot: DiscardHunkSnapshot, token: string) {
    return this.post<{ ok: true }>('discard-hunk', { ...snapshot, token }, '');
  }
  deleteUntracked(paths: string[], token: string) { return this.post('delete-untracked', { token }, JSON.stringify(paths)); }
  filePatch(params: Record<string, unknown>, patch?: string) { return this.post<unknown>('file-patch', params, patch); }
  compare(params: Record<string, unknown>) { return this.get<Record<string, unknown>>('compare', params); }
  async compareFile(params: Record<string, unknown>) {
    let page: number | null = 0;
    let text = '';
    while (page !== null) {
      const pageResult: PatchPageResponse = await this.get<PatchPageResponse>('compare', { ...params, mode: 'file', patchPage: page });
      text += pageResult.text;
      page = pageResult.next ?? null;
    }
    return text;
  }
  inspect(params: Record<string, unknown>) { return this.get<Record<string, unknown>>('inspect', params); }
  async inspectPatch(params: Record<string, unknown>) {
    const response = await transportFetch(this.base('inspect', params));
    if (!response.ok) throw new Error((await response.text()) || response.statusText);
    return response.text();
  }
  tags(params: Record<string, unknown> = {}) { return this.get<{ tags: TagItem[] }>('tags', params); }
  stashes(params?: Record<string, unknown>): Promise<StashEntry[]>;
  stashes(params: Record<string, unknown>, body: unknown): Promise<{ok: true}>;
  stashes(params: Record<string, unknown> = {}, body?: unknown) { return body === undefined ? this.get<StashEntry[]>('stashes', params) : this.post<{ok: true}>('stashes', params, body); }
  reviewStash(op: string, id = '', slot = '', includeUntracked = false) { return this.get<StashReview>('stashes', { op, id, slot, includeUntracked: includeUntracked ? '1' : undefined }); }
  stashFiles(id: string) { return this.get<{ files: Array<{path: string; status: string; source?: string}> }>('stashes', { op: 'show', id, mode: 'files' }); }
  async stashFilePatch(id: string, file: string, source: string) {
    let page: number | null = 0;
    let text = '';
    while (page !== null) {
      const pageResult: PatchPageResponse = await this.get<PatchPageResponse>('stashes', { op: 'show', id, mode: 'file', file, source, patchPage: page });
      text += pageResult.text;
      page = pageResult.next ?? null;
    }
    return text;
  }
  worktrees(params?: Record<string, unknown>): Promise<WorktreeEntry[]>;
  worktrees(params: Record<string, unknown>, body: unknown): Promise<Record<string, unknown>>;
  worktrees(params: Record<string, unknown> = {}, body?: unknown) { return body === undefined ? this.get<WorktreeEntry[]>('worktrees', params) : this.post<Record<string, unknown>>('worktrees', params, body); }
  network<T = Record<string, unknown>>(params: Record<string, unknown> = {}, body?: unknown) { return body === undefined ? this.get<T>('network', params) : this.post<T>('network', params, body); }
  networkReview(ref: string, counts = false) { return this.get<NetworkReview>('network', { ref, counts: counts ? '1' : undefined }); }
  networkSettings() { return this.get<NetworkSettings>('network', { op: 'settings' }); }
  staleTracking(name: string): Promise<StaleTrackingSnapshot>;
  staleTracking(name: string, ticket: string, refs: string[]): Promise<{ deleted: string[] }>;
  staleTracking(name: string, ticket?: string, refs?: string[]) { return refs ? this.post<{ deleted: string[] }>('network', { op: 'stale-tracking', name, ticket }, refs.join('\0')) : this.get<StaleTrackingSnapshot>('network', { op: 'stale-tracking', name }); }
  networkProgress() { return this.get<NetworkBranchState>('network-progress'); }
  rewrite<T = RewriteInfo>(params: Record<string, unknown> = {}, body?: unknown) { return body === undefined ? this.get<T>('rewrite', params) : this.post<T>('rewrite', params, body); }
  reset(params: Record<string, unknown> = {}, body?: unknown) { return body === undefined ? this.get<ResetPlan>('reset', params) : this.post<ResetPlan>('reset', params, body); }
  createBranch(name: string, at: string, switchBranch = false, expected?: string) { return this.post('branch', { at, switch: switchBranch ? '1' : undefined, expected }, name); }
  runAction<T = Record<string, unknown>>(op: string, params: Record<string, unknown> = {}, body?: unknown) {
    return (body === undefined ? this.get<T>('action', { op, ...params }) : this.post<T>('action', { op, ...params }, body));
  }
  switchBranch(name: string, token?: string) { return this.post('switch', { token }, name); }
  getBackups(page = 0, q = '') { return this.get<BackupListResponse>('rewrite', { op: 'backups', page, q }); }
  getConflict(file: string) { return this.get<ConflictDetails>('action', { op: 'conflict', file }); }
  resolveConflict(review: ConflictDetails, choice: ConflictChoice, text: string) {
    return this.runAction('resolve-conflict', { file: review.file, token: review.token, choice }, choice === 'edit' ? text : '');
  }
  patchPage(params: Record<string, unknown>) { return this.get<PatchPageResponse>('patch', { ...params, preview: '1' }); }
  downloadBinary(path: string, query: Record<string, unknown>, body?: unknown) {
    return transportFetch(this.base(path, query), { method: body === undefined ? 'GET' : 'POST', headers: clientHeaders, body: postBody(body) });
  }
  private async getText(path: string, query: Record<string, unknown>): Promise<string> {
    const response = await transportFetch(this.base(path, query));
    if (!response.ok) throw new Error((await response.text()) || response.statusText);
    return response.text();
  }
}
