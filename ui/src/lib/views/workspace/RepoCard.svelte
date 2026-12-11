<script lang="ts">
  import { ArrowRight, Trash2 } from '@lucide/svelte';
  import type { WorkspaceEntry } from '../../types/git';
  import Badge from '../../components/ui/Badge.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  let { repo, canForget, onclick, onforget }: { repo: WorkspaceEntry; canForget: boolean; onclick: () => void; onforget: () => void } = $props();
  const attention = $derived(Boolean(repo.error || repo.summaryError || repo.operation || repo.changed || repo.ahead || repo.behind || repo.tracking === 'unavailable'));
</script>
<li class="repo-card-item"><article class="repo-card">
  <button class="repo-card-main" type="button" disabled={Boolean(repo.error)} onclick={onclick}>
    <span class="repo-name">{repo.name}<ArrowRight size={14} /></span>
    <span class="repo-path">{repo.path}</span>
    <span class="repo-labels">
      {#if repo.error || repo.summaryError}<Badge tone="danger">{repo.error || repo.summaryError}</Badge>
      {:else}
        {#if repo.branch}<Badge tone="accent">{repo.branch}</Badge>{/if}
        {#if repo.operation}<Badge tone="attention">{repo.operation}</Badge>{/if}
        {#if repo.changed}<Badge tone="attention">{repo.changed} changed</Badge>{/if}
        {#if repo.ahead}<Badge tone="accent">{repo.ahead} ahead</Badge>{/if}
        {#if repo.behind}<Badge tone="attention">{repo.behind} behind</Badge>{/if}
        {#if !attention && repo.checkedAt}<Badge tone="good">Clean</Badge>{/if}
        {#if repo.tracking === 'unavailable'}<Badge tone="attention">Upstream unavailable</Badge>
        {:else if repo.tracking === 'no-remote'}<Badge>No remote configured</Badge>
        {:else if repo.tracking === 'unconfigured'}<Badge>No upstream set</Badge>{/if}
      {/if}
    </span>
  </button>
  {#if canForget}<IconButton label={`Forget ${repo.name}`} onclick={onforget}><Trash2 size={15} /></IconButton>{/if}
</article></li>
