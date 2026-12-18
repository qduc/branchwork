<script lang="ts">
  import { onMount } from 'svelte';
  import { GitBranch, ArrowUp, ArrowDown, RefreshCw, Timer } from '@lucide/svelte';
  import { checkoutStore as store } from '../../stores/checkout.svelte';
  import { tracking, fetchAge, fetchIntervals } from '../../stores/tracking.svelte';
  let { onaction, onchanges }: { onaction: (id: string) => void; onchanges: (staged: boolean) => void } = $props();
  let now = $state(Date.now());
  const status = $derived(store.status);
  const info = $derived(tracking.destination || 'Tracking information unavailable');
  const disabled = $derived(store.loading || store.busy || tracking.fetching || !!store.action?.operation || !!store.progress);
  const age = $derived(fetchAge(tracking.fetched, Math.max(now, tracking.fetched ?? 0)));
  const stale = $derived(!tracking.fetched || now - tracking.fetched >= 3600000);
  let autoFetchedCheckout = '';
  $effect(() => {
    const checkout = store.id;
    const ref = status?.currentRef;
    const head = status?.head;
    void tracking.load(checkout, ref, head).then(() => {
      if (!checkout || !store.status || checkout !== store.id || autoFetchedCheckout === checkout) return;
      autoFetchedCheckout = checkout;
      if (ref && head && tracking.available) void tracking.fetch('open');
    });
  });
  $effect(() => {
    const minutes = tracking.interval;
    if (!minutes) return;
    const timer = window.setInterval(() => void tracking.fetch(true), minutes * 60000);
    return () => clearInterval(timer);
  });
  onMount(() => {
    const clock = window.setInterval(() => now = Date.now(), 30000);
    function completed(event: Event) {
      const { checkout, ref } = (event as CustomEvent).detail;
      tracking.record(checkout, ref);
    }
    window.addEventListener('branchwork:fetched', completed);
    return () => {
      window.removeEventListener('branchwork:fetched', completed);
      clearInterval(clock);
    };
  });
</script>

<footer class="checkout-status" aria-label="Checkout status">
  <button class="branch" title={'Switch branch · ' + (status?.branch ?? '')} onclick={() => onaction('branch-picker')}>
    <GitBranch size={13}/><span>{status?.branch || 'Loading…'}</span>
  </button>
  {#if tracking.counts}
    <button aria-label={tracking.counts.ahead + ' outgoing commits'} title={'Outgoing to ' + info + ' · ' + age} onclick={() => onaction('network:outgoing')}>
      <ArrowUp size={13}/>{tracking.counts.ahead}
    </button>
    <button aria-label={tracking.counts.behind + ' incoming commits'} title={'Incoming from ' + info + ' · ' + age} onclick={() => onaction('network:incoming')}>
      <ArrowDown size={13}/>{tracking.counts.behind}
    </button>
  {/if}
  {#if status}
    <button class="changes" onclick={() => onchanges(false)}>{status.changedCount ? status.changedCount + ' changed' : 'Clean'}</button>
    {#if status.stagedCount}
      <button title="Review staged changes" onclick={() => onchanges(true)}>{status.stagedCount} staged</button>
    {/if}
  {/if}
  <div class="spacer"></div>
  {#if tracking.available}
    <button class:stale disabled={disabled} title={tracking.failure || 'Fetch ' + info + ' · ' + age} onclick={() => tracking.fetch()}>
      <RefreshCw size={12}/>{tracking.fetching ? 'Fetching…' : tracking.failure ? 'Fetch failed · retry' : age}
    </button>
    {#if tracking.canSchedule}
      <label title={'Automatic fetch for ' + info + ' while this checkout is visible'}>
        <Timer size={13}/>
        <select aria-label="Automatic fetch for this upstream" value={tracking.interval} onchange={e => tracking.schedule(Number(e.currentTarget.value))}>
          {#each fetchIntervals as minutes}
            <option value={minutes}>{minutes ? 'Every ' + minutes + ' min' : 'Manual'}</option>
          {/each}
        </select>
      </label>
    {/if}
  {:else if status?.currentRef && status.head === ''}
    <button title="Create the first commit before setting an upstream" onclick={() => onchanges(false)}>No commits yet</button>
  {:else if status?.currentRef}
    <button onclick={() => onaction('remote-settings')}>{tracking.state === 'loading' ? 'Checking tracking…' : tracking.state === 'untracked' ? 'Set upstream…' : 'Tracking unavailable'}</button>
  {/if}
</footer>
<style>
  footer, button, label { display:flex; align-items:center; gap:4px; white-space:nowrap }
  footer { flex:none; height:26px; padding:0 8px; overflow-x:auto; scrollbar-width:none; font-size:12px; background:var(--color-side); border-top:1px solid var(--color-line); color:var(--color-muted) }
  button, label { flex:none; height:22px; padding:0 5px; border-radius:3px }
  button:hover:enabled, label:hover { color:var(--color-text); background:var(--color-raised) }
  .branch { max-width:25vw; color:var(--color-text) }
  .branch span { overflow:hidden; text-overflow:ellipsis }
  .changes { border-left:1px solid var(--color-line-strong); padding-left:10px }
  select { padding-block:0; padding-left:0; font:inherit; color:inherit; min-height:0; height:20px; border:none; background-color:transparent; cursor:pointer }
  .spacer { flex:1 }
  .stale { text-decoration:underline dotted; text-underline-offset:3px }
  @media (max-width:630px) { footer { gap:0 } }
</style>
