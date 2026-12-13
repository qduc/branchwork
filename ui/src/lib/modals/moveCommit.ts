import { tick } from 'svelte';

/** Keep keyboard focus on the moved commit, even at the end of the list. */
export async function moveCommit<T>(rows: T[], index: number, step: number, event: MouseEvent) {
  const next = index + step;
  if (next < 0 || next >= rows.length) return;
  const trigger = event.currentTarget;
  if (!(trigger instanceof HTMLButtonElement)) return;
  const controls = trigger.parentElement;
  [rows[index], rows[next]] = [rows[next], rows[index]];
  await tick();
  const button = trigger.disabled ? controls?.querySelector<HTMLButtonElement>('button:enabled') : trigger;
  button?.focus();
}
