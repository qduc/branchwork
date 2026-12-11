import { expect, it } from 'vitest';
import { buildFileTree, filterFileTree, paginateFiles } from './file-tree';

it('builds, filters, and paginates files', () => {
  const tree = buildFileTree([{ path: 'src/z.ts' }, { path: 'README.md' }, { path: 'src/a.ts' }]);
  expect(tree.map(node => node.name)).toEqual(['src', 'README.md']);
  expect(filterFileTree(tree, 'a.ts')[0].children[0].name).toBe('a.ts');
  expect(paginateFiles(Array.from({ length: 101 }), 3, 50)).toMatchObject({ page: 3, pages: 3, total: 101 });
});

it('retains both paths when a changed file also appears as a directory', () => {
  const removed = { path: 'docs', status: 'D' };
  const added = { path: 'docs/README.md', status: 'A' };
  for (const files of [[removed, added], [added, removed]]) {
    expect(buildFileTree(files)).toMatchObject([
      { name: 'docs', folder: true, file: removed, children: [{ name: 'README.md', file: added }] }
    ]);
  }
});
