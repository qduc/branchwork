import type { CommitRow } from '../types/git';

interface Point { x: number; y: number }
interface Lane { id: string; color: number }
interface GraphPath { from: Point; to: Point; color: number }
interface GraphRow { lane: number; color: number; paths: GraphPath[] }
export interface CommitGraph { rows: GraphRow[]; width: number; rowHeight: number }

const rowHeight = 36;
const center = rowHeight / 2;
const laneSpacing = 14;

export function computeCommitGraph(commits: CommitRow[]): CommitGraph {
  const remaining = new Set(commits.map(commit => commit.id));
  const rows: GraphRow[] = [];
  let lanes: Lane[] = [];
  let nextColor = 0;
  let maxLanes = 0;

  for (const commit of commits) {
    remaining.delete(commit.id);
    const incomingLane = lanes.findIndex(lane => lane.id === commit.id);
    const lane = incomingLane < 0 ? lanes.length : incomingLane;
    const color = lanes[lane]?.color ?? nextColor++ % 6;
    const nextLanes = lanes.filter((_, index) => index !== lane);
    const paths: GraphPath[] = [];
    const connect = (fromLane: number, fromY: number, toLane: number, toY: number, color: number) => {
      paths.push({
        from: { x: fromLane * laneSpacing + laneSpacing / 2, y: fromY },
        to: { x: toLane * laneSpacing + laneSpacing / 2, y: toY },
        color,
      });
    };

    const parents = [...new Set(commit.parents)].filter(id => remaining.has(id));
    const destinations = parents.map((id, index) => {
      const active = nextLanes.find(lane => lane.id === id);
      if (active) return active;
      const parent = { id, color: index === 0 ? color : nextColor++ % 6 };
      nextLanes.splice(lane + index, 0, parent);
      return parent;
    });

    for (const [index, active] of lanes.entries()) {
      if (index === lane) connect(index, 0, lane, center, color);
      else connect(index, 0, nextLanes.indexOf(active), rowHeight, active.color);
    }
    for (const parent of destinations) {
      connect(lane, center, nextLanes.indexOf(parent), rowHeight, parent.color);
    }

    rows.push({ lane: lane * laneSpacing + laneSpacing / 2, color, paths });
    maxLanes = Math.max(maxLanes, lane + 1, nextLanes.length);
    lanes = nextLanes;
  }

  return { rows, width: Math.max(44, maxLanes * laneSpacing), rowHeight };
}
