import { expect, it } from 'vitest';
import { buildFileTree, filterFileTree, paginateFiles } from './file-tree';

it('builds, filters, and paginates files', () => {
  const tree = buildFileTree([{ path: 'src/z.ts' }, { path: 'README.md' }, { path: 'src/a.ts' }]);
  expect(tree.map(node => node.name)).toEqual(['src', 'README.md']);
  expect(filterFileTree(tree, 'a.ts')[0].children[0].name).toBe('a.ts');
  expect(paginateFiles(Array.from({ length: 101 }), 3, 50)).toMatchObject({ page: 3, pages: 3, total: 101 });
});
