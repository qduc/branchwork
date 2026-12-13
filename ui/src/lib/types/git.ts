export interface TransferProgress {
  operation?: string;
  remote?: string;
  branch?: string;
  state: 'active' | 'succeeded' | 'failed' | 'paused';
  message: string;
}
export interface RepoStatus {
  root: string;
  repo: string;
  branch: string;
  changedCount: number;
  stagedCount: number;
  trackedChanges: boolean;
  tree?: string;
  currentRef?: string;
  head?: string;
  staged?: string[];
  unstaged?: string[];
  untracked?: string[];
  stagedCodes?: string;
  unstagedCodes?: string;
  operation?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  action?: ActionSnapshot;
}
export interface WorkspaceEntry {
  id: string;
  name: string;
  path: string;
  branch: string | null;
  changed: number;
  ahead: number | null;
  behind: number | null;
  operation: string | null;
  error: string | null;
  summaryError?: string;
  tracking: 'known' | 'unavailable' | 'no-remote' | 'unconfigured' | null;
  progress: TransferProgress | null;
  checkedAt: number | null;
}
export interface WorkspaceResponse { repos: WorkspaceEntry[]; defaultId: string | null; canAdd: boolean }
export interface DirectorySelection { path: string; separator: '/' | '\\' }
export interface BranchTarget { ref: string; name: string; branch: string; kind: 'local' | 'remote'; oid: string }
export interface ActionSnapshot {
  operation?: string;
  recovery?: { stamp: string } | null;
  head?: string;
  currentRef?: string;
  conflicts?: string[];
  details?: string[];
  branches?: BranchTarget[] | null;
  localBranches?: string[];
  remoteBranches?: string[];
  [key: string]: unknown;
}
export interface BranchInfo { name: string; ref: string; head?: string; current?: boolean; worktree?: string; remote?: boolean }
export interface OperationRecovery { operation: string; message?: string; actions?: string[] }
export interface CommitRow {
  id: string;
  parents: string[];
  subject: string;
  author: string;
  date: string;
  refs: string;
  hiddenRefs?: number;
}
export interface HistoryPageResponse {
  rows: CommitRow[];
  nextCursor: string | null;
  previousCursor?: string | null;
  found?: true;
  page?: number;
  cursor?: string | null;
}
export interface ChangedFile { path: string; oldPath?: string; status?: string; staged?: boolean; untracked?: boolean; conflicts?: boolean }
export interface PagedFilesResponse { files: ChangedFile[]; total: number; page: number; pages: number; folders?: FolderCount[] }
export interface FolderCount { path: string; count: number }
export interface PatchPageResponse { text: string; page: number; pages: number; next: boolean; token: string }
export interface TagItem { name: string; id: string | null; subject?: string }
export type TagsPageResponse = { changed: true } | {
  changed?: false;
  items: TagItem[];
  exact: TagItem | null;
  total: number;
  matches: number;
  offset: number;
  version: string;
};
export interface StashEntry { id: string; slot: string; title: string }
export interface WorktreeEntry { path: string; branch: string | null; head: string | null; current: boolean; main: boolean; bare: boolean; locked: boolean; prunable: boolean; missing: boolean; openable: boolean; removable: boolean }
export interface RemoteSettings { name: string; fetch: string; push: string; [key: string]: unknown }
export interface StaleTrackingSnapshot { remote: string; ticket: string; refs: Array<{ ref: string; oid: string; trackedBy: string[] }> }
export type ConflictChoice = 'worktree' | 'edit' | 'ours' | 'theirs' | 'delete';
export interface ConflictDetails {
  file: string;
  operation: string;
  markerSize: number;
  token: string;
  sideNames: { ours: string; theirs: string };
  sides: Array<{ stage: 1 | 2 | 3; oid: string; text: string | null; available: boolean }>;
  worktree: { missing: boolean; text: string | null };
  choices: ConflictChoice[];
}
export interface ConflictBlock { start: number; end: number; ours: string; base?: string; theirs: string; marker: string }
export interface RewriteInfo { eligible: boolean; reason?: string; head?: string; branch?: string; count?: number; canDrop?: boolean; message?: string; token?: string; rows?: Array<{ id: string; subject: string; action: string; target?: string }>; previous?: string; [key: string]: unknown }
export type AutosquashPlan = RewriteInfo;
export interface SequencePlan { entries: Array<{ id: string; command: string; subject?: string }>; [key: string]: unknown }
export interface ResetPlan { head: string; branch: string; target: string; token: string; changed: string[]; count: number; local: string[]; localCount: number; staged: number; unstaged: number; stagedAfter: number }
export interface ResetResult { backedUp: boolean; stashed: boolean; stash: string | null }
export interface BackupListResponse { backups: Array<{ id: string; subject: string }>; total?: number; page?: number; pages?: number; start?: number; end?: number }
export interface CompareSummary { from: string; to: string; fromLabel: string; toLabel: string; leftCount: number; rightCount: number; pageSize: number }
export interface CompareCommitPage { from: string; to: string; rows: Array<{ side: 'left' | 'right'; id: string; subject: string }>; nextOffset: number | null }
export interface LineInspectionTarget { ref: string; path: string; start: number; end: number }
export interface TreePage { revision: string; entries: Array<{ path: string; kind: string }>; nextCursor: string | null }
export interface MergePolicy { mergeMode?: string; mergeBlock?: string }
export interface NetworkReview extends MergePolicy { fetchIdentity?: string; fetchUrl?: string; pushUrl?: string; kind: string; checkout: boolean; fetch: boolean; update: boolean; current: boolean; worktree: string; 'switch-update': boolean; 'switch-rebase': boolean; 'pull-rebase': boolean; 'pull-merge': boolean; push: boolean; 'push-lease': boolean; publish: boolean; 'delete-remote': boolean; head: string; oid: string; upstreamOid: string; remote: string; branch: string; ticket: string; counts: { ahead: number; behind: number } | null }
export interface NetworkSettings { remotes: Array<{ name: string; fetch: string[]; push: string[] }>; localBranches: Array<{ name: string; ref: string; upstream: string; missingUpstream: boolean }>; remoteBranches: string[]; head: string; ticket: string }
export interface StashReview { branch: string; token: string; files: string[] }
export interface MergeRelationship { kind: 'unrelated' | 'fast-forward' | 'diverged' | 'ancestor'; ahead: number; behind: number; base?: string }
export type ToastTone = 'info' | 'success' | 'warning' | 'error';
