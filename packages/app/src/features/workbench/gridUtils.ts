// src/features/workbench/gridUtils.ts
import type {
  EditorGroupLayout,
  EditorGroupLayoutNode,
  GridNode,
  GridOrientation,
  GroupBounds,
  GroupId,
  SizeClass,
  SplitDirection,
} from './types';

export const MIN_BRANCH_RATIO = 0.12;

/**
 * Ensures sibling size ratios are finite, positive, clamped above MIN_BRANCH_RATIO (where feasible),
 * and sum to exactly 1.
 */
export function normalizeSizes(sizes: number[], count?: number): number[] {
  const n = count ?? sizes.length;
  if (n <= 0) return [];
  if (n === 1) return [1];

  const minRatio = Math.min(MIN_BRANCH_RATIO, 1 / (n * 2));
  const cleaned: number[] = [];
  for (let i = 0; i < n; i++) {
    const raw = sizes[i];
    cleaned.push(typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 1 / n);
  }
  const initialSum = cleaned.reduce((a, b) => a + b, 0);
  const scaled = initialSum > 0 ? cleaned.map((s) => s / initialSum) : cleaned.map(() => 1 / n);
  const clamped = scaled.map((s) => Math.max(minRatio, s));
  const clampedSum = clamped.reduce((a, b) => a + b, 0);
  const normalized = clamped.map((s) => s / clampedSum);

  // Adjust final element slightly for exact floating-point sum = 1
  const prefixSum = normalized.slice(0, -1).reduce((a, b) => a + b, 0);
  normalized[normalized.length - 1] = Math.max(0.0001, 1 - prefixSum);
  return normalized;
}

/** Returns all leaf group IDs in left-to-right, top-to-bottom grid order (1-based viewColumn order). */
export function getLeafGroupIds(node: GridNode): GroupId[] {
  if (node.kind === 'leaf') return [node.groupId];
  const result: GroupId[] = [];
  for (const child of node.children) {
    result.push(...getLeafGroupIds(child));
  }
  return result;
}

export function gridContainsGroup(node: GridNode, groupId: GroupId): boolean {
  if (node.kind === 'leaf') return node.groupId === groupId;
  return node.children.some((c) => gridContainsGroup(c, groupId));
}

export function getRootOrientation(node: GridNode): GridOrientation {
  return node.kind === 'branch' ? node.orientation : 'h';
}

/**
 * Splits a leaf group along `direction` ('right' | 'left' | 'down' | 'up').
 * Reuses an enclosing branch if it already has the same orientation; otherwise wraps the leaf in a new branch.
 */
export function splitLeaf(
  root: GridNode,
  targetGroupId: GroupId,
  newGroupId: GroupId,
  direction: SplitDirection,
): GridNode {
  const axis: GridOrientation = direction === 'right' || direction === 'left' ? 'h' : 'v';
  const insertBefore = direction === 'left' || direction === 'up';
  const newLeaf: GridNode = { kind: 'leaf', groupId: newGroupId };

  const visit = (node: GridNode): { node: GridNode; changed: boolean } => {
    if (node.kind === 'leaf') {
      if (node.groupId !== targetGroupId) return { node, changed: false };
      return {
        changed: true,
        node: {
          kind: 'branch',
          orientation: axis,
          children: insertBefore ? [newLeaf, node] : [node, newLeaf],
          sizes: [0.5, 0.5],
        },
      };
    }

    // If a direct child is the target leaf AND this branch matches the split axis, insert into it directly
    const directIdx = node.children.findIndex(
      (c) => c.kind === 'leaf' && c.groupId === targetGroupId,
    );
    if (directIdx >= 0 && node.orientation === axis) {
      const targetSize = node.sizes[directIdx] ?? 1 / node.children.length;
      const half = targetSize / 2;
      const nextChildren = [...node.children];
      const nextSizes = [...node.sizes];
      const insertAt = insertBefore ? directIdx : directIdx + 1;
      nextChildren.splice(insertAt, 0, newLeaf);
      nextSizes.splice(directIdx, 1, half, half);
      return {
        changed: true,
        node: {
          kind: 'branch',
          orientation: node.orientation,
          children: nextChildren,
          sizes: normalizeSizes(nextSizes, nextChildren.length),
        },
      };
    }

    let changed = false;
    const nextChildren = node.children.map((child) => {
      if (changed) return child;
      const res = visit(child);
      if (res.changed) changed = true;
      return res.node;
    });

    if (!changed) return { node, changed: false };
    return {
      changed: true,
      node: {
        kind: 'branch',
        orientation: node.orientation,
        children: nextChildren,
        sizes: normalizeSizes(node.sizes, nextChildren.length),
      },
    };
  };

  return visit(root).node;
}

/**
 * Removes a leaf group from the grid tree, collapsing any single-child branches
 * and re-normalizing remaining sibling sizes so `sum(sizes) === 1`.
 */
export function removeLeaf(root: GridNode, groupId: GroupId): GridNode | null {
  if (root.kind === 'leaf') {
    return root.groupId === groupId ? null : root;
  }

  const nextChildren: GridNode[] = [];
  const nextSizes: number[] = [];

  for (let i = 0; i < root.children.length; i++) {
    const child = root.children[i]!;
    const pruned = removeLeaf(child, groupId);
    if (pruned) {
      nextChildren.push(pruned);
      nextSizes.push(root.sizes[i] ?? 1 / root.children.length);
    }
  }

  if (nextChildren.length === 0) return null;
  if (nextChildren.length === 1) return nextChildren[0]!;

  return {
    kind: 'branch',
    orientation: root.orientation,
    children: nextChildren,
    sizes: normalizeSizes(nextSizes, nextChildren.length),
  };
}

/** Updates the size array of the branch located at `path` (array of child indices from root). */
export function resizeBranch(root: GridNode, path: number[], sizes: number[]): GridNode {
  if (path.length === 0) {
    if (root.kind !== 'branch') return root;
    return {
      ...root,
      sizes: normalizeSizes(sizes, root.children.length),
    };
  }
  if (root.kind !== 'branch') return root;

  const [head, ...rest] = path;
  if (head < 0 || head >= root.children.length) return root;

  const nextChildren = root.children.map((child, idx) =>
    idx === head ? resizeBranch(child, rest, sizes) : child,
  );
  return {
    ...root,
    children: nextChildren,
  };
}

/** Sets every branch in the grid tree to equal child proportions. */
export function evenGridSizes(root: GridNode): GridNode {
  if (root.kind === 'leaf') return root;
  const count = root.children.length;
  const equal = normalizeSizes(
    Array.from({ length: count }, () => 1 / count),
    count,
  );
  return {
    ...root,
    children: root.children.map((c) => evenGridSizes(c)),
    sizes: equal,
  };
}

/** Flips the root branch orientation (`h` ↔ `v`) when the grid has multiple groups. */
export function flipRootOrientation(root: GridNode): GridNode {
  if (root.kind !== 'branch') return root;
  return {
    ...root,
    orientation: root.orientation === 'h' ? 'v' : 'h',
  };
}

/** Swaps two leaf group IDs inside the grid tree (used for moveGroup left/right/up/down). */
export function swapLeafGroups(root: GridNode, groupA: GroupId, groupB: GroupId): GridNode {
  if (groupA === groupB) return root;
  const visit = (node: GridNode): GridNode => {
    if (node.kind === 'leaf') {
      if (node.groupId === groupA) return { kind: 'leaf', groupId: groupB };
      if (node.groupId === groupB) return { kind: 'leaf', groupId: groupA };
      return node;
    }
    return {
      ...node,
      children: node.children.map(visit),
    };
  };
  return visit(root);
}

/** Computes normalized (0..1) bounding boxes for every leaf group in the grid tree. */
export function computeNormalizedBounds(
  node: GridNode,
  rect: GroupBounds = { x: 0, y: 0, width: 1, height: 1 },
): Record<GroupId, GroupBounds> {
  if (node.kind === 'leaf') {
    return { [node.groupId]: rect };
  }

  const sizes = normalizeSizes(node.sizes, node.children.length);
  const result: Record<GroupId, GroupBounds> = {};
  let offset = 0;

  for (let i = 0; i < node.children.length; i++) {
    const ratio = sizes[i]!;
    const childRect: GroupBounds =
      node.orientation === 'h'
        ? {
            x: rect.x + offset * rect.width,
            y: rect.y,
            width: ratio * rect.width,
            height: rect.height,
          }
        : {
            x: rect.x,
            y: rect.y + offset * rect.height,
            width: rect.width,
            height: ratio * rect.height,
          };
    offset += ratio;
    Object.assign(result, computeNormalizedBounds(node.children[i]!, childRect));
  }
  return result;
}

/** Finds the nearest neighboring group in a cardinal direction using geometric bounds. */
export function findNeighborGroup(
  root: GridNode,
  groupId: GroupId,
  direction: 'left' | 'right' | 'above' | 'below',
  boundsMap?: Record<GroupId, GroupBounds>,
): GroupId | null {
  const bounds = boundsMap && Object.keys(boundsMap).length > 0 ? boundsMap : computeNormalizedBounds(root);
  const current = bounds[groupId];
  if (!current) return null;

  const cx = current.x + current.width / 2;
  const cy = current.y + current.height / 2;

  let bestId: GroupId | null = null;
  let bestScore = Infinity;

  for (const [candidateId, rect] of Object.entries(bounds)) {
    if (candidateId === groupId) continue;
    const tx = rect.x + rect.width / 2;
    const ty = rect.y + rect.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    let valid = false;
    let primary = 0;
    let secondary = 0;

    if (direction === 'right' && dx > 0.001) {
      valid = true;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (direction === 'left' && dx < -0.001) {
      valid = true;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (direction === 'below' && dy > 0.001) {
      valid = true;
      primary = dy;
      secondary = Math.abs(dx);
    } else if (direction === 'above' && dy < -0.001) {
      valid = true;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    if (!valid) continue;
    const score = primary + secondary * 1.5;
    if (score < bestScore) {
      bestScore = score;
      bestId = candidateId;
    }
  }

  return bestId;
}

/** Counts maximum horizontal columns and vertical rows required by the grid tree. */
export function countGridDimensions(node: GridNode): { columns: number; rows: number } {
  if (node.kind === 'leaf') return { columns: 1, rows: 1 };
  const childDims = node.children.map(countGridDimensions);
  if (node.orientation === 'h') {
    return {
      columns: childDims.reduce((sum, d) => sum + d.columns, 0),
      rows: Math.max(...childDims.map((d) => d.rows), 1),
    };
  }
  return {
    columns: Math.max(...childDims.map((d) => d.columns), 1),
    rows: childDims.reduce((sum, d) => sum + d.rows, 0),
  };
}

export function getSizeClassGridCaps(sizeClass: SizeClass): { maxColumns: number; maxRows: number; maxGroups: number } {
  switch (sizeClass) {
    case 'compact':
      return { maxColumns: 1, maxRows: 2, maxGroups: 2 };
    case 'medium':
      return { maxColumns: 2, maxRows: 2, maxGroups: 4 };
    case 'expanded':
    default:
      return { maxColumns: 4, maxRows: 3, maxGroups: 8 };
  }
}

/** Converts internal GridNode tree into VS Code-compatible EditorGroupLayout (`0` = horizontal, `1` = vertical). */
export function toVSCodeLayout(root: GridNode): EditorGroupLayout {
  if (root.kind === 'leaf') {
    return { orientation: 0, groups: [{ size: 1 }] };
  }

  const convertChild = (node: GridNode, size: number): EditorGroupLayoutNode => {
    if (node.kind === 'leaf') {
      return { size: Number(size.toFixed(4)) };
    }
    const sizes = normalizeSizes(node.sizes, node.children.length);
    return {
      size: Number(size.toFixed(4)),
      groups: node.children.map((c, idx) => convertChild(c, sizes[idx]!)),
    };
  };

  const sizes = normalizeSizes(root.sizes, root.children.length);
  return {
    orientation: root.orientation === 'h' ? 0 : 1,
    groups: root.children.map((c, idx) => convertChild(c, sizes[idx]!)),
  };
}

/**
 * Rebuilds a GridNode tree from a VS Code-compatible EditorGroupLayout descriptor,
 * reusing existing group IDs first and allocating new ones as needed.
 */
export function fromVSCodeLayout(
  layout: EditorGroupLayout,
  existingGroupIds: GroupId[],
  allocGroupId: () => GroupId,
  maxTotalGroups = 8,
): { grid: GridNode; groupIds: GroupId[]; clamped: boolean } {
  const usedIds: GroupId[] = [];
  let cursor = 0;
  let clamped = false;

  const takeGroupId = (): GroupId => {
    const id = existingGroupIds[cursor] ?? allocGroupId();
    cursor++;
    usedIds.push(id);
    return id;
  };

  const buildNodes = (
    nodes: EditorGroupLayoutNode[],
    orientation: GridOrientation,
  ): GridNode => {
    const safeNodes = Array.isArray(nodes) && nodes.length > 0 ? nodes : [{}];
    const children: GridNode[] = [];
    const sizes: number[] = [];

    for (const item of safeNodes) {
      if (usedIds.length >= maxTotalGroups) {
        clamped = true;
        break;
      }
      const rawSize = typeof item?.size === 'number' && item.size > 0 ? item.size : 1;
      if (Array.isArray(item?.groups) && item.groups.length > 0) {
        const childOrientation: GridOrientation = orientation === 'h' ? 'v' : 'h';
        children.push(buildNodes(item.groups, childOrientation));
        sizes.push(rawSize);
      } else {
        children.push({ kind: 'leaf', groupId: takeGroupId() });
        sizes.push(rawSize);
      }
    }

    if (children.length === 0) {
      return { kind: 'leaf', groupId: takeGroupId() };
    }
    if (children.length === 1) {
      return children[0]!;
    }
    return {
      kind: 'branch',
      orientation,
      children,
      sizes: normalizeSizes(sizes, children.length),
    };
  };

  const rootOrientation: GridOrientation = layout.orientation === 1 ? 'v' : 'h';
  const grid = buildNodes(layout.groups, rootOrientation);
  return { grid, groupIds: usedIds, clamped };
}

/** Validates that a deserialized GridNode is structurally sound and only references known groups. */
export function sanitizeGridNode(node: unknown, validGroupIds: Set<GroupId>): GridNode | null {
  if (!node || typeof node !== 'object') return null;
  const candidate = node as Record<string, unknown>;
  if (candidate.kind === 'leaf') {
    if (typeof candidate.groupId === 'string' && validGroupIds.has(candidate.groupId)) {
      return { kind: 'leaf', groupId: candidate.groupId };
    }
    return null;
  }
  if (candidate.kind === 'branch' && Array.isArray(candidate.children)) {
    const orientation: GridOrientation = candidate.orientation === 'v' ? 'v' : 'h';
    const rawSizes = Array.isArray(candidate.sizes) ? candidate.sizes : [];
    const children: GridNode[] = [];
    const sizes: number[] = [];
    for (let i = 0; i < candidate.children.length; i++) {
      const sanitized = sanitizeGridNode(candidate.children[i], validGroupIds);
      if (sanitized) {
        children.push(sanitized);
        sizes.push(typeof rawSizes[i] === 'number' ? (rawSizes[i] as number) : 1);
      }
    }
    if (children.length === 0) return null;
    if (children.length === 1) return children[0]!;
    return {
      kind: 'branch',
      orientation,
      children,
      sizes: normalizeSizes(sizes, children.length),
    };
  }
  return null;
}
