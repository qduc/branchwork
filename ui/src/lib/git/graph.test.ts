import { describe, expect, it } from 'vitest';
import { computeCommitGraph } from './graph';

const row = (id: string, parents: string[] = []) => ({ id, parents, subject: id, author: 'A', date: '2026-01-01', refs: '' });

describe('commit graph', () => {
  it('carries both merge parents across intervening rows and into their commits', () => {
    const graph = computeCommitGraph([
      row('merge', ['main', 'side']),
      row('side', ['base']),
      row('main', ['base']),
      row('base'),
    ]);
    const [merge, side, main, base] = graph.rows;
    const laneAt = (x: number, y: number) => ({ x, y });

    expect(merge.paths).toEqual([
      { from: laneAt(merge.lane, 18), to: laneAt(main.lane, 36), color: main.color },
      { from: laneAt(merge.lane, 18), to: laneAt(side.lane, 36), color: side.color },
    ]);
    expect(side.paths).toContainEqual({ from: laneAt(main.lane, 0), to: laneAt(main.lane, 36), color: main.color });
    expect(side.paths).toContainEqual({ from: laneAt(side.lane, 0), to: laneAt(side.lane, 18), color: side.color });

    const sideToBase = side.paths.find(path => path.from.y === 18)!;
    const baseThroughMain = main.paths.find(path => path.from.x === sideToBase.to.x && path.from.y === 0)!;
    expect(baseThroughMain).toEqual({
      from: laneAt(sideToBase.to.x, 0), to: laneAt(base.lane, 36), color: base.color,
    });
    expect(main.paths).toContainEqual({ from: laneAt(main.lane, 18), to: laneAt(base.lane, 36), color: base.color });
    expect(base.paths).toEqual([{ from: laneAt(base.lane, 0), to: laneAt(base.lane, 18), color: base.color }]);
  });

  it('leaves omitted parents and unrelated commits disconnected', () => {
    const graph = computeCommitGraph([row('tip', ['omitted']), row('unrelated')]);
    expect(graph.rows.map(row => row.paths)).toEqual([[], []]);
  });

  it('sizes the graph to show every active lane', () => {
    const parents = ['a', 'b', 'c', 'd', 'e'];
    const graph = computeCommitGraph([row('merge', parents), ...parents.map(id => row(id))]);
    expect(graph.width).toBeGreaterThan(graph.rows[0].paths[4].to.x + 4);
  });

  it('handles an empty history', () => {
    expect(computeCommitGraph([])).toEqual({ rows: [], width: 44, rowHeight: 36 });
  });
});
