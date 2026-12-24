import type {
  ActionSnapshot, BackupListResponse, ConflictChoice, ConflictDetails, NetworkReview, NetworkSettings, TransferProgress,
  PagedFilesResponse, PatchPageResponse, RepoStatus, ResetPlan, ResetResult, RewriteInfo, StashEntry, StaleTrackingSnapshot, StashReview,
  TagsPageResponse, WorkspaceEntry, WorkspaceResponse, WorktreeEntry
} from '../types/git';
import { createCancellableReadJob, requestJson, transportFetch } from './transport';

const clientHeaders = { 'X-Client': 'workbench', 'Content-Type': 'text/plain;charset=UTF-8' };
const qs = (values: Record<string, unknown> = {}) => new URLSearchParams(
  Object.entries(values).filter(([key, value]) =>
    value !== undefined && value !== null && (value !== '' || key === 'head' || key === 'currentRef'))
    .map(([key, value]) => [key, String(value)])
).toString();

export { ApiError } from './transport';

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
  workspaceSummary(id: string) { return requestJson<WorkspaceEntry>(`/api/workspace?${qs({ summary: id })}`, { cache: 'no-store' }); }
  workspaceAction(op: string, body?: unknown, extra: Record<string, unknown> = {}) {
    return requestJson<Record<string, unknown>>(`/api/workspace?${qs({ op, ...extra })}`, {
      method: 'POST', headers: clientHeaders, body: postBody(body)
    });
  }
  getStatus(summary = false) { return this.get<RepoStatus>('status', { summary: summary ? '1' : undefined }); }
  getActionState() { return this.get<ActionSnapshot>('action', { op: 'state', recovery: 'availability' }); }
  branchSummary() {
    return this.get<{ head: string; branches: Array<{ ref: string; oid: string; merged: boolean; worktree: string; ahead?: number; behind?: number }> }>('branches', { summary: 1 });
  }
  readHistory(params: Record<string, unknown>) {
    return createCancellableReadJob(this.base('history/cancel'), (signal, requestId) =>
      transportFetch(this.base('history', { ...params, paged: '1', requestId }), { signal, cache: 'no-store' }));
  }
  readCommitFiles(id: string, params: Record<string, unknown>) {
    return createCancellableReadJob(this.base('file-list/cancel'), (signal, requestId) =>
      transportFetch(this.base('files', { id, filePage: 0, ...params, requestId }), { signal, cache: 'no-store' }));
  }
  getCommitParents(id: string, details = false, signal?: AbortSignal) { return this.get<{ parents: string[]; subjects: Record<string, string> }>('files', { id, mode: 'parents', details: details ? '1' : undefined }, signal); }
  getCommitFiles(id: string, params: Record<string, unknown> = {}) { return this.get<PagedFilesResponse>('files', { id, filePage: '0', ...params }); }
  getCommitDiff(id: string, file: string, params: Record<string, unknown> = {}, signal?: AbortSignal) { return this.getText('diff', { id, file, ...params }, signal); }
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
  stageFile(file: string, tree: string, snapshot: string, checkout?: Pick<CheckoutRevision, 'head' | 'currentRef'>) { return this.post<{ ok: true; tree?: string }>('index', { op: 'stage-file', ...checkout, returnTree: 1, file, tree, snapshot }, ''); }
  unstageFile(file: string, tree: string, snapshot: string) { return this.post<{ ok: true; tree?: string }>('index', { op: 'unstage-file', file, tree, snapshot }, ''); }
  commit(message: string, revision: CheckoutRevision, amend?: '1' | 'message') {
    return this.post<{ ok: true; id: string; currentRef: string | null }>('commit', { ...revision, amend }, message);
  }
  previewAmend(revision: CheckoutRevision) {
    return this.get<{ message: string; paths: string[]; count: number }>('commit', { amend: '1', ...revision });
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
  reviewDeleteUntracked(revision: CheckoutRevision, paths: string[]) {
    type Review = { token: string; files: Array<{ path: string; bytes: number; symlink: boolean }> };
    return paths.length === 1
      ? this.get<Review>('delete-untracked', { ...revision, file: paths[0] })
      : this.post<Review>('delete-untracked', { ...revision, mode: 'review' }, paths.join('\0'));
  }
  deleteUntracked(revision: CheckoutRevision, paths: string[], token: string) {
    return paths.length === 1
      ? this.post<{ ok: true }>('delete-untracked', { ...revision, file: paths[0], token }, '')
      : this.post<{ ok: true }>('delete-untracked', { ...revision, mode: 'apply', token }, paths.join('\0'));
  }
  stageBatch(revision: CheckoutRevision, paths: string[], staged: boolean, reviewed?: { file: string; snapshot: string }) {
    return this.post<{ ok: true; tree?: string }>('index', { ...revision, ...reviewed, returnTree: staged ? undefined : 1, op: staged ? 'unstage-batch' : 'stage-batch' }, paths.join('\0'));
  }
  reviewFilePatch(area: 'staged' | 'unstaged' | 'working', paths: string[]) {
    return this.post<{ token: string; bytes: number }>('file-patch', { area, mode: 'review' }, paths.join('\0'));
  }
  compare(params: Record<string, unknown>) { return this.get<Record<string, unknown>>('compare', params); }
  compareFile(params: Record<string, unknown>, signal?: AbortSignal) {
    return this.readPatchPages('compare', { ...params, mode: 'file' }, signal);
  }
  workingFile(ref: string, file: string, signal?: AbortSignal) {
    return this.readPatchPages('inspect', { op: 'working', mode: 'file', ref, file }, signal);
  }
  inspect<T = Record<string, unknown>>(params: Record<string, unknown>, signal?: AbortSignal) { return this.get<T>('inspect', params, signal); }
  /** The text of an exact Git blob, or null when it is binary or too large to read. */
  readBlob(id: string, signal?: AbortSignal) { return this.inspect<string | null>({ op: 'object', id }, signal); }
  async inspectPatch(params: Record<string, unknown>) {
    const response = await transportFetch(this.base('inspect', params));
    if (!response.ok) throw new Error((await response.text()) || response.statusText);
    return response.text();
  }
  tags(params: Record<string, unknown> = {}) { return this.get<TagsPageResponse>('tags', { ...params, mode: 'page' }); }
  stashes(params?: Record<string, unknown>): Promise<StashEntry[]>;
  stashes(params: Record<string, unknown>, body: unknown): Promise<{ok: true}>;
  stashes(params: Record<string, unknown> = {}, body?: unknown) { return body === undefined ? this.get<StashEntry[]>('stashes', params) : this.post<{ok: true}>('stashes', params, body); }
  reviewStash(op: string, id = '', slot = '', includeUntracked = false) { return this.get<StashReview>('stashes', { op, id, slot, includeUntracked: includeUntracked ? '1' : undefined }); }
  stashFiles(id: string) { return this.get<{ files: Array<{path: string; status: string; source?: string}> }>('stashes', { op: 'show', id, mode: 'split' }); }
  stashFilePatch(id: string, file: string, source: string) {
    return this.readPatchPages('stashes', { op: 'show', id, mode: 'file', file, source });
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
  networkProgress() { return this.get<TransferProgress | null>('network-progress'); }
  rewrite<T = RewriteInfo>(params: Record<string, unknown> = {}, body?: unknown) { return body === undefined ? this.get<T>('rewrite', params) : this.post<T>('rewrite', params, body); }
  reset(params?: Record<string, unknown>): Promise<ResetPlan>;
  reset(params: Record<string, unknown>, body: string): Promise<ResetResult>;
  reset(params: Record<string, unknown> = {}, body?: string) {
    return body === undefined ? this.get<ResetPlan>('reset', params) : this.post<ResetResult>('reset', params, body);
  }
  createBranch(name: string, at: string, switchFrom?: Pick<CheckoutRevision, 'head' | 'currentRef'>) {
    return this.post('branch', { at, switch: switchFrom ? '1' : undefined, ...switchFrom }, name);
  }
  runAction<T = Record<string, unknown>>(op: string, params: Record<string, unknown> = {}, body?: unknown) {
    return (body === undefined ? this.get<T>('action', { op, ...params }) : this.post<T>('action', { op, ...params }, body));
  }
  getBackups(page = 0, q = '') { return this.get<BackupListResponse>('rewrite', { op: 'backups', page, q }); }
  getConflict(file: string) { return this.get<ConflictDetails>('action', { op: 'conflict', file }); }
  getConflictDiff(review: ConflictDetails, from: 1 | 2 | 3, to: 1 | 2 | 3, signal?: AbortSignal) {
    return this.get<{ text: string; abbreviated: boolean }>('action',
      { op: 'conflict-diff', file: review.file, token: review.token, from, to }, signal);
  }
  resolveConflict(review: ConflictDetails, choice: ConflictChoice, text: string) {
    return this.runAction('resolve-conflict', { file: review.file, token: review.token, choice }, choice === 'edit' ? text : '');
  }
  patchPage(params: Record<string, unknown>) { return this.get<PatchPageResponse>('patch', { ...params, preview: '1' }); }
  downloadBinary(path: string, query: Record<string, unknown>, body?: unknown) {
    return transportFetch(this.base(path, query), { method: body === undefined ? 'GET' : 'POST', headers: clientHeaders, body: postBody(body) });
  }
  private async readPatchPages(path: string, query: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    let expectedPatch: string | undefined;
    const chunks: string[] = [];
    for (let patchPage = 0; ; patchPage++) {
      const result = await this.get<PatchPageResponse>(path, { ...query, patchPage, expectedPatch }, signal);
      chunks.push(result.text);
      if (!result.next) return chunks.join('');
      expectedPatch = result.token;
    }
  }
  private async getText(path: string, query: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const response = await transportFetch(this.base(path, query), { signal });
    if (!response.ok) throw new Error((await response.text()) || response.statusText);
    return response.text();
  }
}
