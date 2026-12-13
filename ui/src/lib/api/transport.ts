import type { DirectorySelection } from '../types/git';

export const isNative = () => typeof window !== 'undefined' && typeof window.__TAURI__?.core?.invoke === 'function';

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

export async function transportFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const { signal } = options;
  if (signal?.aborted) throw abortError();
  if (!isNative()) return fetch(path, options);
  const promise = window.__TAURI__!.core.invoke<{ status: number; mime: string; body: string | null }>('desktop_request', {
    method: options.method ?? 'GET',
    path,
    body: options.body ?? null
  });
  const result = signal ? await Promise.race([
    promise,
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(abortError()), { once: true }))
  ]) : await promise;
  if (signal?.aborted) throw abortError();
  const body = [204, 205, 304].includes(result.status) ? null : result.body ?? '';
  return new Response(body, { status: result.status, headers: { 'Content-Type': result.mime } });
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await transportFetch(path, options);
  if (!response.ok) throw new ApiError((await response.text()) || response.statusText, response.status);
  return response.status === 204 ? (undefined as T) : response.json() as Promise<T>;
}

export function randomRequestId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createCancellableReadJob(cancelEndpoint: string, bodyFactory: (signal: AbortSignal, requestId: string) => Promise<Response>) {
  const controller = new AbortController();
  const requestId = randomRequestId();
  const run = bodyFactory(controller.signal, requestId);
  const cancel = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    void transportFetch(`${cancelEndpoint}?${new URLSearchParams({ requestId })}`, {
      method: 'POST',
      headers: { 'X-Client': 'workbench' }
    }).catch(() => undefined);
  };
  return { controller, requestId, run, cancel };
}

export async function openNativeRepository(): Promise<string | null> {
  if (!isNative()) return null;
  return window.__TAURI__!.core.invoke('open_repository');
}

export async function chooseNativeDirectory(purpose: string, initialPath?: string): Promise<DirectorySelection | null> {
  if (!isNative()) return null;
  return window.__TAURI__!.core.invoke('choose_directory', { purpose, initialPath: initialPath || null });
}

export async function saveNativePatchSeries(checkout: string, commits: string[]): Promise<boolean | null> {
  if (!isNative()) return null;
  return window.__TAURI__!.core.invoke('save_patch', { checkout, commits: commits.join(',') });
}

export async function saveNativeFilePatch(checkout: string, area: string, paths: string[], token?: string): Promise<string | null> {
  if (!isNative()) return null;
  return window.__TAURI__!.core.invoke('save_file_patch', { checkout, area, paths, token });
}

export const rememberNativeCheckout = (id: string | null) => isNative() && window.__TAURI__!.core.invoke('remember_checkout', { id });
export const revealNativeRepository = (id: string) => isNative() && window.__TAURI__!.core.invoke('reveal_repository', { id });
export function listenNative(event: 'branchwork://open-repository' | 'branchwork://switch-repository', handler: (payload: unknown) => void) {
  return window.__TAURI__?.event?.listen(event, ({ payload }) => handler(payload));
}
