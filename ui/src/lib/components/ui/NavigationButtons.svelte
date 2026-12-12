<script lang="ts">
  import { ArrowLeft, ArrowRight } from '@lucide/svelte';
  import { router } from '../../stores/router.svelte';
  import IconButton from './IconButton.svelte';
</script>

<IconButton label="Back" shortcut="Alt+ArrowLeft" size="sm" disabled={!router.canBack} onclick={() => router.back()}><ArrowLeft size={14} /></IconButton>
<IconButton label="Forward" shortcut="Alt+ArrowRight" size="sm" disabled={!router.canForward} onclick={() => router.forward()}><ArrowRight size={14} /></IconButton>
