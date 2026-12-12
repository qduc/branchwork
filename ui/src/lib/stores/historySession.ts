export type InspectorState = {
  query: string;
  directory: string;
  parent: string;
  page: number;
  path: string;
};

export type LogState = {
  filters: Record<string, string>;
  page: number;
  cursor?: string;
  commitId?: string | null;
  scrollTop: number;
  scrollLeft: number;
  inspector?: InspectorState;
};

const logs = new Map<string, LogState>();
const inspectors = new Map<string, Map<string, InspectorState>>();

export function savedLog(checkout: string) {
  return logs.get(checkout);
}

export function rememberLog(checkout: string, state: LogState) {
  logs.set(checkout, state);
}

export function savedInspector(checkout: string, commit: string) {
  return inspectors.get(checkout)?.get(commit);
}

export function rememberInspector(checkout: string, commit: string, state?: InspectorState) {
  if (!state) {
    inspectors.get(checkout)?.delete(commit);
    return;
  }
  let commits = inspectors.get(checkout);
  if (!commits) inspectors.set(checkout, commits = new Map());
  commits.set(commit, state);
}
