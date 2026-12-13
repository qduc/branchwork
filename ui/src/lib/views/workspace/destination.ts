import type { DirectorySelection } from '../../types/git';

function normalizedPath(path: string, windows: boolean) {
  return (windows ? path.replaceAll('\\', '/') : path).replace(/\/+$/, '');
}

export function underParent(selection: DirectorySelection, current: string, previousParent: string, fallback = '') {
  const { path, separator } = selection;
  const parent = path.endsWith(separator) ? path : path + separator;
  const leaf = destinationLeaf(current, previousParent, separator === '\\') || fallback;
  return { destination: parent + leaf, start: parent.length };
}

export function selectFolderName(field: HTMLInputElement, start: number) {
  field.focus();
  field.setSelectionRange(start, field.value.length);
  // Selecting the leaf does not reliably scroll long paths into view.
  field.scrollLeft = field.scrollWidth;
}

export function destinationLeaf(path: string, pickedParent: string, windows: boolean) {
  const normalized = normalizedPath(path, windows);
  const parent = normalizedPath(pickedParent, windows);
  const atPickedParent = pickedParent && (windows
    ? normalized.toLowerCase() === parent.toLowerCase()
    : normalized === parent);
  if (atPickedParent) return '';
  const leaf = normalized.split('/').at(-1) ?? '';
  return leaf === '.' || leaf === '..' || (windows && /^[A-Za-z]:$/.test(leaf)) ? '' : leaf;
}

// A convenience for the parent picker, never a substitute for Git validation.
// Leave credentials, query strings, encoded paths and unusual names to the user.
export function cloneFolderName(source: string, windows: boolean) {
  let path = source;
  if (windows && /^[A-Za-z]:[\\/]/.test(source)) path = source.slice(3).replaceAll('\\', '/');
  else if (!windows && source.startsWith('/')) path = source.slice(1);
  else {
    const remote = /^(?:(?:https?|git):\/\/|ssh:\/\/(?:git@)?)([\w.-]+)\/(.+)$/.exec(source)
      ?? /^git@([\w.-]+):(.+)$/.exec(source);
    if (!remote || !remote[1].split('.').every(label => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))) return '';
    path = remote[2];
    if (/\s/.test(path)) return '';
  }
  const parts = path.replace(/\/$/, '').split('/');
  if (!parts.every(part => /^[\w-][\w .-]*$/.test(part))) return '';
  const name = parts.at(-1)!.replace(/\.git$/, '');
  if (/[. ]$/.test(name) || (windows && /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name))) return '';
  return name;
}
