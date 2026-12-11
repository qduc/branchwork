import { afterEach, expect, it, vi } from 'vitest';
import { createCancellableReadJob, transportFetch } from './transport';

afterEach(() => { vi.unstubAllGlobals(); delete window.__TAURI__; });

it('does not start fetch after an abort', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  controller.abort();
  await expect(transportFetch('/api/status', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetcher).not.toHaveBeenCalled();
});

it('cancels a superseded read and posts its endpoint cancellation', async () => {
  const fetcher = vi.fn(() => Promise.reject(new DOMException('aborted', 'AbortError')));
  vi.stubGlobal('fetch', fetcher);
  let signal: AbortSignal | undefined;
  const job = createCancellableReadJob('/api/history/cancel', (current) => {
    signal = current;
    return new Promise<Response>(() => undefined);
  });
  job.cancel();
  expect(signal?.aborted).toBe(true);
  expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('/api/history/cancel?requestId='), expect.any(Object));
  void job.run.catch(() => undefined);
});
