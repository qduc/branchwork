// Shorten only the shared folders of same-named items. Compute over
// the whole list so filtering down to one row keeps its identifying path.
export function sharedFolders(items: { name: string; path: string }[], separator?: string) {
  const first = new Map<string, string>();
  const shared = new Map<string, string>();
  for (const { name, path } of items) {
    const previous = shared.get(name) ?? first.get(name);
    if (previous === undefined) {
      first.set(name, path);
      continue;
    }
    if (previous === path) continue;
    let i = 0;
    while (i < previous.length && previous[i] === path[i]) i++;
    const delimiter = separator ?? (path.startsWith('/') ? '/' : '\\');
    shared.set(name, path.slice(0, path.lastIndexOf(delimiter, i - 1) + 1));
  }
  return shared;
}
