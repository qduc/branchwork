<script lang="ts">
  interface Option { value: string; label: string; }
  let { value = $bindable(''), options, label, onchange }: { value?: string; options: Option[]; label: string; onchange?: (value: string) => void } = $props();
  function select(next: string) { value = next; onchange?.(next); }
</script>
<div class="segmented" role="group" aria-label={label}>{#each options as option}<button type="button" class:active={value === option.value} aria-pressed={value === option.value} onclick={() => select(option.value)}>{option.label}</button>{/each}</div>
