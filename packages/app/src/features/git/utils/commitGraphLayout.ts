// src/features/git/utils/commitGraphLayout.ts

import type { GitGraphCommit } from '../types';

export const GRAPH_LANE_COLORS = [
  '#4fc1ff',
  '#73c991',
  '#e2c08d',
  '#c586c0',
  '#f48771',
  '#56b6c2',
  '#d19a66',
  '#98c379',
];

export interface CommitGraphEdge {
  fromLane: number;
  toLane: number;
  color: string;
}

export interface CommitGraphRowLayout {
  commit: GitGraphCommit;
  lane: number;
  color: string;
  isHead: boolean;
  /** Edges connecting from top of row into commit circle (lanes passing through or converging). */
  incomingEdges: CommitGraphEdge[];
  /** Edges connecting from commit / pass-through lanes down toward next row. */
  outgoingEdges: CommitGraphEdge[];
  maxLaneCount: number;
}

/**
 * Computes branch lane assignments and top/bottom connector edges for a
 * topo-ordered commit stream so each row can draw crisp per-row SVGs.
 */
export function computeCommitGraphLayout(
  commits: readonly GitGraphCommit[],
): CommitGraphRowLayout[] {
  let activeHashes: Array<string | null> = [];
  let activeColors: Array<string> = [];
  let nextColorIdx = 0;

  const allocColor = () => {
    const col = GRAPH_LANE_COLORS[nextColorIdx % GRAPH_LANE_COLORS.length]!;
    nextColorIdx++;
    return col;
  };

  let maxColsSeen = 1;
  const rows: CommitGraphRowLayout[] = [];

  for (const commit of commits) {
    // Locate all lanes expecting this commit hash
    const matchingLanes: number[] = [];
    for (let i = 0; i < activeHashes.length; i++) {
      if (activeHashes[i] === commit.hash) matchingLanes.push(i);
    }

    let commitLane: number;
    let commitColor: string;

    if (matchingLanes.length > 0) {
      commitLane = matchingLanes[0]!;
      commitColor = activeColors[commitLane] || allocColor();
    } else {
      const free = activeHashes.indexOf(null);
      if (free >= 0) {
        commitLane = free;
      } else {
        commitLane = activeHashes.length;
        activeHashes.push(null);
        activeColors.push('');
      }
      commitColor = allocColor();
      activeColors[commitLane] = commitColor;
    }

    const incomingEdges: CommitGraphEdge[] = [];
    for (let i = 0; i < activeHashes.length; i++) {
      if (activeHashes[i] === commit.hash) {
        incomingEdges.push({
          fromLane: i,
          toLane: commitLane,
          color: activeColors[i] || commitColor,
        });
      } else if (activeHashes[i] !== null) {
        incomingEdges.push({
          fromLane: i,
          toLane: i,
          color: activeColors[i] || commitColor,
        });
      }
    }

    // Clear merged lanes other than commitLane
    for (let i = 0; i < matchingLanes.length; i++) {
      const ml = matchingLanes[i]!;
      activeHashes[ml] = null;
    }
    activeHashes[commitLane] = null;

    // Assign parent commits into outgoing lanes
    const outgoingEdges: CommitGraphEdge[] = [];
    for (let i = 0; i < activeHashes.length; i++) {
      if (activeHashes[i] !== null) {
        outgoingEdges.push({
          fromLane: i,
          toLane: i,
          color: activeColors[i] || commitColor,
        });
      }
    }

    const parents = commit.parents;
    parents.forEach((parentHash, pIdx) => {
      if (pIdx === 0) {
        // First parent tries to stay in commitLane unless another lane already tracks parentHash
        const existingIdx = activeHashes.indexOf(parentHash);
        if (existingIdx >= 0) {
          outgoingEdges.push({
            fromLane: commitLane,
            toLane: existingIdx,
            color: activeColors[existingIdx] || commitColor,
          });
        } else {
          activeHashes[commitLane] = parentHash;
          activeColors[commitLane] = commitColor;
          outgoingEdges.push({
            fromLane: commitLane,
            toLane: commitLane,
            color: commitColor,
          });
        }
      } else {
        // Secondary merge parent: reuse existing lane or allocate a branch lane
        const existingIdx = activeHashes.indexOf(parentHash);
        if (existingIdx >= 0) {
          outgoingEdges.push({
            fromLane: commitLane,
            toLane: existingIdx,
            color: activeColors[existingIdx] || allocColor(),
          });
        } else {
          let free = activeHashes.indexOf(null);
          if (free < 0) {
            free = activeHashes.length;
            activeHashes.push(null);
            activeColors.push('');
          }
          const branchColor = allocColor();
          activeHashes[free] = parentHash;
          activeColors[free] = branchColor;
          outgoingEdges.push({
            fromLane: commitLane,
            toLane: free,
            color: branchColor,
          });
        }
      }
    });

    // Trim trailing null slots cleanly
    while (activeHashes.length > 0 && activeHashes[activeHashes.length - 1] === null) {
      activeHashes.pop();
      activeColors.pop();
    }

    const rowMax = Math.max(
      commitLane + 1,
      activeHashes.length,
      ...incomingEdges.map((e) => Math.max(e.fromLane, e.toLane) + 1),
      ...outgoingEdges.map((e) => Math.max(e.fromLane, e.toLane) + 1),
    );
    maxColsSeen = Math.max(maxColsSeen, rowMax);

    const isHead = commit.refs.some((r) => r.startsWith('HEAD ->') || r === 'HEAD');
    rows.push({
      commit,
      lane: commitLane,
      color: commitColor,
      isHead,
      incomingEdges,
      outgoingEdges,
      maxLaneCount: rowMax,
    });
  }

  // Normalize global lane width budget for aligned SVG columns
  for (const r of rows) {
    r.maxLaneCount = maxColsSeen;
  }

  return rows;
}
