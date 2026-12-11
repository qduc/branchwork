import type { ChangedFile } from '../types/git';

export interface FileTreeNode { name: string; path: string; folder: boolean; children: FileTreeNode[]; file?: ChangedFile }

export function buildFileTree(files: ChangedFile[]): FileTreeNode[] {
  const roots: FileTreeNode[] = [];
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    let children = roots;
    let path = '';
    parts.forEach((name, index) => {
      path = path ? `${path}/${name}` : name;
      const last = index === parts.length - 1;
      let node = children.find(candidate => candidate.path === path);
      if (!node) {
        node = { name, path, folder: !last, children: [], file: last ? file : undefined };
        children.push(node);
      } else if (last) {
        node.file = file;
      } else {
        node.folder = true;
      }
      children = node.children;
    });
  }
  const sort = (nodes: FileTreeNode[]): FileTreeNode[] => nodes
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
    .map(node => ({ ...node, children: sort(node.children) }));
  return sort(roots);
}

export function filterFileTree(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return nodes;
  return nodes.flatMap(node => {
    const children = filterFileTree(node.children, query);
    return node.path.toLocaleLowerCase().includes(needle) || children.length ? [{ ...node, children }] : [];
  });
}

export function paginateFiles<T>(items: T[], page = 1, size: 50 | 100 = 50) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const safePage = Math.min(Math.max(1, page), pages);
  return { items: items.slice((safePage - 1) * size, safePage * size), page: safePage, pages, total: items.length };
}
