// Keep native button focus and its context menu while moving through search results.
export function navigateResults(event: KeyboardEvent, list: HTMLElement | undefined, searchId: string) {
  if (!list || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const buttons = [...list.querySelectorAll<HTMLButtonElement>('button[data-result]:not(:disabled)')];
  const index = buttons.indexOf(event.currentTarget as HTMLButtonElement);
  event.preventDefault();
  if (event.key === 'ArrowDown') buttons[index + 1]?.focus();
  else if (index === 0) document.getElementById(searchId)?.focus();
  else buttons[index < 0 ? buttons.length - 1 : index - 1]?.focus();
}
