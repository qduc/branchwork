import type { CommitRow } from '../types/git';

export interface GraphNode { x: number; y: number; id: string; color: number }
export interface GraphPath { from: GraphNode; to: { x: number; y: number }; color: number }
export interface CommitGraph { nodes: GraphNode[]; paths: GraphPath[]; width: number; rowHeight: number }

const laneHeight = 36;
export function computeCommitGraph(rows: CommitRow[]): CommitGraph {
  const lanes: string[] = [];
  const nodes: GraphNode[] = [];
  const paths: GraphPath[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    let lane = lanes.indexOf(row.id);
    if (lane < 0) { lane = 0; while (lanes[lane] && lanes[lane] !== row.id) lane++; lanes[lane] = row.id; }
    const node: GraphNode = { x: lane, y: index * laneHeight, id: row.id, color: lane % 6 };
    nodes.push(node);
    const previous = new Set<string>();
    for (const parent of row.parents) {
      if (!previous.has(parent)) {
        previous.add(parent);
        let parentLane = lanes.indexOf(parent);
        if (parentLane < 0) {
          parentLane = lanes.length === 0 ? 0 : lane + previous.size;
          while (lanes[parentLane] && lanes[parentLane] !== parent) parentLane++;
          lanes[parentLane] = parent;
        }
        paths.push({ from: node, to: { x: parentLane, y: (index + 1) * laneHeight }, color: parentLane % 6 });
      }
    }
    const firstParent = row.parents[0];
    lanes.splice(lane, 1, firstParent);
    for (let i = lane + 1; i < lanes.length;) {
      if (previous.has(lanes[i])) lanes.splice(i, 1);
      else i++;
    }
  }
  return { nodes, paths, width: Math.max(1, ...nodes.map(node => node.x + 1)), rowHeight: laneHeight };
}
