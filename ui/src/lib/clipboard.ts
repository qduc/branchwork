import { toasts } from './stores/toast.svelte';

export async function copyText(value: string, description: string) {
  try {
    await navigator.clipboard.writeText(value);
    toasts.notify(description + ' copied', 'success');
  } catch (error) { toasts.notifyError(error); }
}
