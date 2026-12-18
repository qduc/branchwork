import { SvelteSet } from 'svelte/reactivity';
import { readSetting, saveSetting } from './storage';
import { BranchworkClient } from '../api/client';
import type { NetworkReview } from '../types/git';
import { checkoutStore as store } from './checkout.svelte';
import { toasts } from './toast.svelte';

export const fetchIntervals = [0, 5, 15, 30, 60] as const;
const key = (id: string, ref: string, review: NetworkReview) =>
  JSON.stringify([id, ref, review.remote, review.branch, review.fetchIdentity]);

export function fetchAge(time: number | undefined, now: number) {
  if (!time || time > now) return 'Fetch time unknown';
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return 'Fetched just now';
  if (minutes < 60) return `Fetched ${minutes}m ago`;
  if (minutes < 1440) return `Fetched ${Math.floor(minutes / 60)}h ago`;
  return `Fetched ${Math.floor(minutes / 1440)}d ago`;
}

class Tracking {
  private request = 0;
  private scope = $state('');
  private snapshot = $state.raw<NetworkReview>();
  private times = new Map<string, number>();
  counts = $derived(this.snapshot?.counts ?? undefined);
  destination = $derived(this.snapshot?.remote && this.snapshot.branch ? this.snapshot.remote + '/' + this.snapshot.branch : '');
  available = $derived(!!this.snapshot?.fetch);
  canSchedule = $derived(this.available && !!this.snapshot?.fetchIdentity);
  interval = $state(0);
  fetched = $state<number>();
  private fetchingScopes = new SvelteSet<string>();
  fetching = $derived(this.fetchingScopes.has(this.scope));
  state = $state<'loading' | 'unavailable' | 'untracked' | 'ready'>('loading');
  failure = $state('');

  async load(id: string, ref?: string, head?: string) {
    const request = ++this.request;
    this.snapshot = undefined;
    this.state = ref && head ? 'loading' : 'unavailable';
    this.fetched = undefined;
    if (!id || !ref || !head) {
      this.interval = 0;
      return;
    }
    try {
      const info = await new BranchworkClient(id).networkReview(ref, true);
      if (request !== this.request) return;
      if (!info.current || info.oid !== head) {
        this.interval = 0;
        this.state = info.oid === head && !info.remote ? 'untracked' : 'unavailable';
        return;
      }
      const scope = key(id, ref, info);
      if (this.scope !== scope) this.failure = '';
      this.scope = scope;
      this.snapshot = info;
      this.fetched = this.times.get(scope);
      this.state = 'ready';
      const saved = Number(readSetting('branchwork.fetch.' + scope));
      this.interval = info.fetchIdentity && fetchIntervals.some(value => value === saved) ? saved : 0;
    } catch {
      if (request === this.request) {
        this.state = 'unavailable';
        this.interval = 0;
      }
    }
  }

  schedule(minutes: number) {
    if (!this.canSchedule || !fetchIntervals.some(value => value === minutes)) return;
    if (!saveSetting('branchwork.fetch.' + this.scope, String(minutes))) {
      toasts.notify('The fetch schedule changed for this window only. The previous schedule may resume next time.', 'warning');
    }
    this.interval = minutes;
  }

  record(checkout: string, ref: string) {
    if (!this.snapshot || this.scope !== key(checkout, ref, this.snapshot)) return;
    this.failure = '';
    this.fetched = Date.now();
    this.times.set(this.scope, this.fetched);
  }

  remoteFetch(checkout: string, ref: string, remote: string) {
    const review = this.snapshot;
    if (!review?.fetch || review.remote !== remote || this.scope !== key(checkout, ref, review)) return;
    const scope = this.scope;
    return () => {
      if (this.scope === scope) this.record(checkout, ref);
    };
  }

  async fetch(automatic: boolean | 'open' = false) {
    const { id, status } = store;
    const ref = status?.currentRef;
    const review = this.snapshot;
    const scope = this.scope;
    if (!ref || !review?.fetch || !scope || this.fetchingScopes.has(scope) || store.busy || store.loading ||
        store.progress || store.action?.operation || review.oid !== status.head ||
        key(id, ref, review) !== scope) return;
    if (automatic === true && (!this.interval || document.hidden || document.querySelector('[role=dialog]'))) return;
    if (automatic === 'open' && (document.hidden || document.querySelector('[role=dialog]'))) return;
    this.fetchingScopes.add(scope);
    try {
      const request = new BranchworkClient(id).network<{ ok: boolean }>({
        op: 'fetch', ref, head: review.head, oid: review.oid,
        ticket: review.ticket, expectedUpstream: review.upstreamOid
      }, '');
      const result = await store.trackNetworkProgress(id, request);
      if (!result.ok) throw new Error('Fetch did not complete.');
      if (scope === this.scope) this.record(id, ref);
      if (id === store.id) await store.refreshAfterOperation(id, Boolean(store.history));
    } catch (error) {
      if (id === store.id && scope === this.scope) {
        this.failure = error instanceof Error ? error.message : String(error);
        if (!automatic) toasts.notifyError(error);
        // A changed tip or URL invalidates the old ticket. Retry with a fresh local review.
        await store.refreshAfterOperation(id);
      }
    } finally { this.fetchingScopes.delete(scope); }
  }
}
export const tracking = new Tracking();
