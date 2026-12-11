<script lang="ts">
  let { status = 'M' }: { status?: string } = $props();
  const tone = $derived(status.includes('U') ? 'danger' : status === '??' ? 'accent' : status.includes('A') ? 'good' : 'neutral');
</script>
<span class="file-status {tone}">{status}</span>
