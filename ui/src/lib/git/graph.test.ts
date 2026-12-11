import { describe, expect, it } from 'vitest';
import { computeCommitGraph } from './graph';

const row = (id: string, parents: string[] = []) => ({ id, parents, subject: id, author: 'A', date: '2026-01-01', refs: '' });

describe('commit graph', () => {
  it('creates nodes and connects merge parents', () => {
    const graph = computeCommitGraph([row('c', ['b', 'd']), row('b', ['a']), row('d', ['a']), row('a')]);
    expect(graph.nodes.map(node => node.id)).toEqual(['c', 'b', 'd', 'a']);
    expect(graph.paths.filter(path => path.from.id === 'c')).toHaveLength(2);
    expect(graph.width).toBeGreaterThanOrEqual(2);
  });
  it('handles an empty history', () => expect(computeCommitGraph([])).toEqual({ nodes: [], paths: [], width: 1, rowHeight: 36 }));
});
