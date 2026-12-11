<script lang="ts">
  interface Option { value: string; label: string; disabled?: boolean }
  let { value = $bindable(''), options, label, onchange }: { value?: string; options: Option[]; label: string; onchange?: (value: string) => void } = $props();
</script>
<label class="select-control"><span class="sr-only">{label}</span><select bind:value aria-label={label} onchange={() => onchange?.(value)}>{#each options as option}<option value={option.value} disabled={option.disabled}>{option.label}</option>{/each}</select></label>
