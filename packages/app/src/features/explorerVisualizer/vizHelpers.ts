// packages/app/src/features/explorerVisualizer/vizHelpers.ts
// Pure, framework-free helpers for Explorer Visualizer:
// hidden/pattern matching, filter matching, sorting, 7 layout algorithms (tidyH, tidyV, radial,
// mindmap, indented, treemap, sunburst), camera math, and Markdown/Mermaid/JSON/SVG export.

import type {
  VizCamera,
  VizFilterMode,
  VizLayoutConfig,
  VizLayoutInputNode,
  VizLayoutOutput,
  VizNode,
  VizPalette,
  VizSortOrder,
} from './types';

export function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

export function isHiddenName(name: string, patterns: readonly string[]): boolean {
  if (!name) return false;
  if (name.startsWith('.')) return true;
  for (let i = 0; i < patterns.length; i++) {
    const p = patterns[i];
    if (!p) continue;
    try {
      if (globToRegExp(p).test(name)) return true;
    } catch {
      /* ignore malformed pattern */
    }
  }
  return false;
}

export function matchFilterQuery(
  name: string,
  relPath: string,
  rawQuery: string,
  mode: VizFilterMode,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return false;
  const n = name.toLowerCase();
  const rp = relPath.toLowerCase();

  if (mode === 'substring') {
    return n.includes(q) || rp.includes(q);
  }
  if (mode === 'glob') {
    try {
      const re = globToRegExp(q.includes('*') || q.includes('?') ? q : `*${q}*`);
      return re.test(name) || re.test(relPath);
    } catch {
      return n.includes(q) || rp.includes(q);
    }
  }
  // fuzzy: ordered subsequence against name first, then relative path
  const fuzzy = (target: string) => {
    let qi = 0;
    for (let i = 0; i < target.length && qi < q.length; i++) {
      if (target.charCodeAt(i) === q.charCodeAt(qi)) qi++;
    }
    return qi === q.length;
  };
  return n.includes(q) || rp.includes(q) || fuzzy(n) || fuzzy(rp);
}

export function getExtension(name: string, isDir: boolean): string {
  if (isDir) return '';
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

export function compareVizNodes(a: VizNode, b: VizNode, order: VizSortOrder): number {
  if (order === 'foldersFirst-name') {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  }
  if (order === 'size') {
    if (a.size !== b.size) return b.size - a.size;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  }
  if (order === 'mtime') {
    if (a.mtime !== b.mtime) return b.mtime - a.mtime;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  }
  if (order === 'type') {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    const extCmp = a.ext.localeCompare(b.ext);
    if (extCmp !== 0) return extCmp;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  }
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatRelativeTime(mtime: number): string {
  if (!Number.isFinite(mtime) || mtime <= 0) return '—';
  const diffMs = Date.now() - mtime;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const d = new Date(mtime);
  return d.toLocaleDateString();
}

export function computeExtAccent(ext: string, isDir: boolean, palette: VizPalette): string {
  if (isDir) return palette.accent;
  switch (ext) {
    case 'ts':
    case 'tsx':
      return '#3178c6';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return '#e2c044';
    case 'json':
    case 'yaml':
    case 'yml':
    case 'toml':
      return '#d9a441';
    case 'css':
    case 'scss':
    case 'sass':
    case 'less':
      return '#38a1db';
    case 'html':
    case 'htm':
      return '#e44d26';
    case 'md':
    case 'mdx':
    case 'txt':
      return '#6ea8fe';
    case 'py':
      return '#4b8bbe';
    case 'rs':
      return '#dea584';
    case 'go':
      return '#00add8';
    case 'java':
    case 'kt':
    case 'kts':
      return '#e07b39';
    case 'svg':
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'webp':
    case 'gif':
      return '#c07bd8';
    case 'sh':
    case 'bash':
    case 'zsh':
      return '#73c991';
    default:
      return palette.labelMuted;
  }
}

export function interpolateHeat(ratio: number, palette: VizPalette): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t < 0.35) return palette.heatLow;
  if (t < 0.72) return palette.heatMid;
  return palette.heatHigh;
}

// ── Camera Math ──────────────────────────────────────────────────────────────

export function cameraScreenToWorld(sx: number, sy: number, cam: VizCamera): { x: number; y: number } {
  return { x: (sx - cam.x) / cam.k, y: (sy - cam.y) / cam.k };
}

export function cameraWorldToScreen(wx: number, wy: number, cam: VizCamera): { x: number; y: number } {
  return { x: wx * cam.k + cam.x, y: wy * cam.k + cam.y };
}

export function zoomCameraAtPoint(
  cam: VizCamera,
  nextK: number,
  focalX: number,
  focalY: number,
  panDx = 0,
  panDy = 0,
  minK = 0.08,
  maxK = 4,
): VizCamera {
  const k = Math.max(minK, Math.min(maxK, nextK));
  const worldX = (focalX - cam.x) / cam.k;
  const worldY = (focalY - cam.y) / cam.k;
  return {
    x: focalX - worldX * k + panDx,
    y: focalY - worldY * k + panDy,
    k,
  };
}

export function computeFitCamera(
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  viewW: number,
  viewH: number,
  padding = 42,
): VizCamera {
  const bw = Math.max(1, bounds.maxX - bounds.minX);
  const bh = Math.max(1, bounds.maxY - bounds.minY);
  const availW = Math.max(40, viewW - padding * 2);
  const availH = Math.max(40, viewH - padding * 2);
  const k = Math.max(0.1, Math.min(1.8, Math.min(availW / bw, availH / bh)));
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  return {
    x: viewW * 0.5 - cx * k,
    y: viewH * 0.5 - cy * k,
    k,
  };
}

// ── Layout Engine (7 algorithms, pure math, O(n) Float32Array output) ────────

export function computeVizLayout(
  nodes: readonly VizLayoutInputNode[],
  rootIndex: number,
  config: VizLayoutConfig,
): VizLayoutOutput {
  const n = nodes.length;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  const ws = new Float32Array(n);
  const hs = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    ws[i] = nodes[i]!.width;
    hs[i] = nodes[i]!.height;
  }

  if (n === 0 || rootIndex < 0 || rootIndex >= n) {
    return { xs, ys, ws, hs, minX: 0, minY: 0, maxX: 200, maxY: 120 };
  }

  const gap = Math.max(6, config.nodeSpacing);
  const levelStep = Math.max(70, config.levelSpacing);

  // Precompute leaf counts for tidy/radial/mindmap balance
  const leafSpan = new Float32Array(n);
  const computeSubtreeSpan = (idx: number, vertical: boolean): number => {
    const node = nodes[idx]!;
    const children = node.childIndices;
    const own = vertical ? node.width : node.height;
    if (children.length === 0) {
      leafSpan[idx] = own + gap;
      return leafSpan[idx]!;
    }
    let sum = 0;
    for (let i = 0; i < children.length; i++) {
      sum += computeSubtreeSpan(children[i]!, vertical);
    }
    leafSpan[idx] = Math.max(own + gap, sum);
    return leafSpan[idx]!;
  };

  let arcs: Float32Array | undefined;

  if (config.layout === 'tidyH') {
    computeSubtreeSpan(rootIndex, false);
    const place = (idx: number, depth: number, top: number) => {
      const node = nodes[idx]!;
      const span = leafSpan[idx]!;
      xs[idx] = depth * levelStep + node.width * 0.5;
      ys[idx] = top + span * 0.5;
      let cursor = top;
      const children = node.childIndices;
      if (children.length > 0) {
        let total = 0;
        for (let i = 0; i < children.length; i++) total += leafSpan[children[i]!]!;
        cursor = top + (span - total) * 0.5;
        for (let i = 0; i < children.length; i++) {
          const ci = children[i]!;
          place(ci, depth + 1, cursor);
          cursor += leafSpan[ci]!;
        }
      }
    };
    place(rootIndex, 0, 0);
  } else if (config.layout === 'tidyV') {
    computeSubtreeSpan(rootIndex, true);
    const vStep = Math.max(74, levelStep * 0.52);
    const place = (idx: number, depth: number, left: number) => {
      const node = nodes[idx]!;
      const span = leafSpan[idx]!;
      xs[idx] = left + span * 0.5;
      ys[idx] = depth * vStep + node.height * 0.5;
      const children = node.childIndices;
      if (children.length > 0) {
        let total = 0;
        for (let i = 0; i < children.length; i++) total += leafSpan[children[i]!]!;
        let cursor = left + (span - total) * 0.5;
        for (let i = 0; i < children.length; i++) {
          const ci = children[i]!;
          place(ci, depth + 1, cursor);
          cursor += leafSpan[ci]!;
        }
      }
    };
    place(rootIndex, 0, 0);
  } else if (config.layout === 'indented') {
    let row = 0;
    const indentX = Math.max(24, Math.min(48, levelStep * 0.18));
    const rowStep = Math.max(28, nodes[rootIndex]!.height + gap * 0.6);
    const place = (idx: number, depth: number) => {
      const node = nodes[idx]!;
      xs[idx] = depth * indentX + node.width * 0.5;
      ys[idx] = row * rowStep + node.height * 0.5;
      row++;
      for (let i = 0; i < node.childIndices.length; i++) {
        place(node.childIndices[i]!, depth + 1);
      }
    };
    place(rootIndex, 0);
  } else if (config.layout === 'mindmap') {
    computeSubtreeSpan(rootIndex, false);
    const root = nodes[rootIndex]!;
    xs[rootIndex] = 0;
    ys[rootIndex] = 0;
    const leftKids: number[] = [];
    const rightKids: number[] = [];
    for (let i = 0; i < root.childIndices.length; i++) {
      if (i % 2 === 0) rightKids.push(root.childIndices[i]!);
      else leftKids.push(root.childIndices[i]!);
    }
    const placeSide = (sideKids: number[], dir: 1 | -1) => {
      let total = 0;
      for (const ci of sideKids) total += leafSpan[ci]!;
      let cursor = -total * 0.5;
      const walk = (idx: number, depth: number, top: number) => {
        const node = nodes[idx]!;
        const span = leafSpan[idx]!;
        xs[idx] = dir * (depth * levelStep);
        ys[idx] = top + span * 0.5;
        let c = top;
        if (node.childIndices.length > 0) {
          let sum = 0;
          for (const ch of node.childIndices) sum += leafSpan[ch]!;
          c = top + (span - sum) * 0.5;
          for (const ch of node.childIndices) {
            walk(ch, depth + 1, c);
            c += leafSpan[ch]!;
          }
        }
      };
      for (const ci of sideKids) {
        walk(ci, 1, cursor);
        cursor += leafSpan[ci]!;
      }
    };
    placeSide(rightKids, 1);
    placeSide(leftKids, -1);
  } else if (config.layout === 'radial') {
    const counts = new Float32Array(n);
    const countLeaves = (idx: number): number => {
      const ch = nodes[idx]!.childIndices;
      if (ch.length === 0) {
        counts[idx] = 1;
        return 1;
      }
      let s = 0;
      for (const c of ch) s += countLeaves(c);
      counts[idx] = Math.max(1, s);
      return counts[idx]!;
    };
    countLeaves(rootIndex);
    const ringStep = Math.max(115, levelStep * 0.85);
    const place = (idx: number, depth: number, a0: number, a1: number) => {
      if (depth === 0) {
        xs[idx] = 0;
        ys[idx] = 0;
      } else {
        const a = (a0 + a1) * 0.5;
        const r = depth * ringStep;
        xs[idx] = Math.cos(a) * r;
        ys[idx] = Math.sin(a) * r;
      }
      const ch = nodes[idx]!.childIndices;
      if (ch.length === 0) return;
      const total = counts[idx]!;
      let cur = a0;
      for (const c of ch) {
        const slice = ((a1 - a0) * counts[c]!) / total;
        place(c, depth + 1, cur, cur + slice);
        cur += slice;
      }
    };
    place(rootIndex, 0, -Math.PI, Math.PI);
  } else if (config.layout === 'treemap') {
    const weights = new Float32Array(n);
    const calcW = (idx: number): number => {
      const node = nodes[idx]!;
      if (node.childIndices.length === 0) {
        weights[idx] = Math.max(1, node.weight);
        return weights[idx]!;
      }
      let s = 0;
      for (const c of node.childIndices) s += calcW(c);
      weights[idx] = Math.max(1, s);
      return weights[idx]!;
    };
    calcW(rootIndex);
    const totalW = Math.max(680, config.canvasW ?? 840);
    const totalH = Math.max(460, config.canvasH ?? 540);
    const slice = (idx: number, x: number, y: number, w: number, h: number, depth: number) => {
      ws[idx] = Math.max(12, w);
      hs[idx] = Math.max(12, h);
      xs[idx] = x + w * 0.5;
      ys[idx] = y + h * 0.5;
      const ch = nodes[idx]!.childIndices;
      if (ch.length === 0) return;
      const pad = 4;
      const header = depth <= 2 ? 18 : 6;
      const ix = x + pad;
      const iy = y + header;
      const iw = Math.max(8, w - pad * 2);
      const ih = Math.max(8, h - header - pad);
      const total = weights[idx]!;
      const horiz = iw >= ih;
      let cursor = horiz ? ix : iy;
      for (const c of ch) {
        const frac = weights[c]! / total;
        if (horiz) {
          const cw = Math.max(6, iw * frac - 2);
          slice(c, cursor, iy, cw, ih, depth + 1);
          cursor += iw * frac;
        } else {
          const chH = Math.max(6, ih * frac - 2);
          slice(c, ix, cursor, iw, chH, depth + 1);
          cursor += ih * frac;
        }
      }
    };
    slice(rootIndex, 0, 0, totalW, totalH, 0);
  } else if (config.layout === 'sunburst') {
    arcs = new Float32Array(n * 4);
    const weights = new Float32Array(n);
    const calcW = (idx: number): number => {
      const node = nodes[idx]!;
      if (node.childIndices.length === 0) {
        weights[idx] = Math.max(1, node.weight);
        return weights[idx]!;
      }
      let s = 0;
      for (const c of node.childIndices) s += calcW(c);
      weights[idx] = Math.max(1, s);
      return weights[idx]!;
    };
    calcW(rootIndex);
    const ringW = 68;
    const place = (idx: number, depth: number, a0: number, a1: number) => {
      const innerR = depth === 0 ? 0 : 48 + (depth - 1) * ringW;
      const outerR = depth === 0 ? 46 : innerR + ringW - 3;
      arcs![idx * 4] = innerR;
      arcs![idx * 4 + 1] = outerR;
      arcs![idx * 4 + 2] = a0;
      arcs![idx * 4 + 3] = a1;
      const midA = (a0 + a1) * 0.5;
      const midR = (innerR + outerR) * 0.5;
      xs[idx] = depth === 0 ? 0 : Math.cos(midA) * midR;
      ys[idx] = depth === 0 ? 0 : Math.sin(midA) * midR;
      ws[idx] = Math.max(24, outerR - innerR);
      hs[idx] = Math.max(18, midR * Math.max(0.08, a1 - a0));
      const ch = nodes[idx]!.childIndices;
      if (ch.length === 0) return;
      const total = weights[idx]!;
      let cur = a0;
      for (const c of ch) {
        const span = ((a1 - a0) * weights[c]!) / total;
        place(c, depth + 1, cur, cur + span);
        cur += span;
      }
    };
    place(rootIndex, 0, -Math.PI * 0.5, Math.PI * 1.5);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const hw = ws[i]! * 0.5;
    const hh = hs[i]! * 0.5;
    if (config.layout === 'sunburst' && arcs) {
      const r = arcs[i * 4 + 1]!;
      minX = Math.min(minX, -r);
      maxX = Math.max(maxX, r);
      minY = Math.min(minY, -r);
      maxY = Math.max(maxY, r);
    } else {
      minX = Math.min(minX, xs[i]! - hw);
      maxX = Math.max(maxX, xs[i]! + hw);
      minY = Math.min(minY, ys[i]! - hh);
      maxY = Math.max(maxY, ys[i]! + hh);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 200;
    maxY = 120;
  }

  return { xs, ys, ws, hs, arcs, minX, minY, maxX, maxY };
}

// ── Exports (Markdown / Mermaid / JSON / SVG) ────────────────────────────────

export function exportTreeAsMarkdown(nodes: readonly VizNode[], rootId: string): string {
  const byParent = new Map<string, VizNode[]>();
  const byId = new Map<string, VizNode>();
  for (const n of nodes) {
    byId.set(n.id, n);
    if (n.parentId) {
      const arr = byParent.get(n.parentId) ?? [];
      arr.push(n);
      byParent.set(n.parentId, arr);
    }
  }
  const lines: string[] = [];
  const walk = (id: string, prefix: string, isLast: boolean, isRoot: boolean) => {
    const node = byId.get(id);
    if (!node) return;
    if (isRoot) {
      lines.push(`${node.name}/`);
    } else {
      lines.push(`${prefix}${isLast ? '└── ' : '├── '}${node.name}${node.isDir ? '/' : ''}`);
    }
    const ch = byParent.get(id) ?? [];
    const nextPrefix = isRoot ? '' : prefix + (isLast ? '    ' : '│   ');
    ch.forEach((c, idx) => walk(c.id, nextPrefix, idx === ch.length - 1, false));
  };
  walk(rootId, '', true, true);
  return lines.join('\n');
}

export function exportTreeAsMermaid(nodes: readonly VizNode[]): string {
  const lines = ['flowchart LR'];
  const idMap = new Map<string, string>();
  nodes.forEach((n, idx) => idMap.set(n.id, `N${idx}`));
  for (const n of nodes) {
    const mid = idMap.get(n.id)!;
    const safeLabel = n.name.replace(/"/g, "'");
    lines.push(n.isDir ? `  ${mid}["${safeLabel}/"]` : `  ${mid}("${safeLabel}")`);
  }
  for (const n of nodes) {
    if (n.parentId && idMap.has(n.parentId)) {
      lines.push(`  ${idMap.get(n.parentId)!} --> ${idMap.get(n.id)!}`);
    }
  }
  return lines.join('\n');
}

export function exportTreeAsJson(nodes: readonly VizNode[], rootId: string): string {
  const byParent = new Map<string, VizNode[]>();
  const byId = new Map<string, VizNode>();
  for (const n of nodes) {
    byId.set(n.id, n);
    if (n.parentId) {
      const arr = byParent.get(n.parentId) ?? [];
      arr.push(n);
      byParent.set(n.parentId, arr);
    }
  }
  const build = (id: string): Record<string, unknown> | null => {
    const node = byId.get(id);
    if (!node) return null;
    const children = (byParent.get(id) ?? []).map((c) => build(c.id)).filter(Boolean);
    return {
      name: node.name,
      path: node.id,
      type: node.isDir ? 'directory' : 'file',
      ...(node.size > 0 ? { size: node.size } : {}),
      ...(node.hidden ? { hidden: true } : {}),
      ...(node.isDir ? { children } : {}),
    };
  };
  return JSON.stringify(build(rootId) ?? {}, null, 2);
}

export function exportTreeAsSvg(
  nodes: readonly VizNode[],
  layout: VizLayoutOutput,
  palette: VizPalette,
  includeLegend = true,
): string {
  const pad = 40;
  const w = Math.max(200, Math.ceil(layout.maxX - layout.minX + pad * 2));
  const h = Math.max(160, Math.ceil(layout.maxY - layout.minY + pad * 2));
  const ox = -layout.minX + pad;
  const oy = -layout.minY + pad;
  const idxMap = new Map<string, number>();
  nodes.forEach((n, i) => idxMap.set(n.id, i));
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const wires: string[] = [];
  const shapes: string[] = [];

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (n.parentId && idxMap.has(n.parentId)) {
      const pi = idxMap.get(n.parentId)!;
      const x1 = (layout.xs[pi]! + ox).toFixed(1);
      const y1 = (layout.ys[pi]! + oy).toFixed(1);
      const x2 = (layout.xs[i]! + ox).toFixed(1);
      const y2 = (layout.ys[i]! + oy).toFixed(1);
      const stroke = n.flags.onMatchPath ? palette.wireHighlight : n.hidden ? palette.hiddenWire : palette.wire;
      const dash = n.hidden ? ' stroke-dasharray="4 3"' : '';
      wires.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${esc(stroke)}" stroke-width="${n.flags.onMatchPath ? 2 : 1.2}"${dash}/>`);
    }
  }

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const nw = layout.ws[i]!;
    const nh = layout.hs[i]!;
    const x = (layout.xs[i]! + ox - nw * 0.5).toFixed(1);
    const y = (layout.ys[i]! + oy - nh * 0.5).toFixed(1);
    const fill = n.isDir ? palette.nodeDir : palette.node;
    const stroke = n.flags.matched ? palette.nodeHighlight : palette.nodeBorder;
    const textFill = n.hidden ? palette.hiddenFile : palette.label;
    shapes.push(
      `<g opacity="${n.flags.faded ? 0.25 : 1}">` +
        `<rect x="${x}" y="${y}" width="${nw.toFixed(1)}" height="${nh.toFixed(1)}" rx="6" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${n.flags.matched ? 2 : 1}"/>` +
        `<text x="${(layout.xs[i]! + ox).toFixed(1)}" y="${(layout.ys[i]! + oy + 4).toFixed(1)}" font-family="system-ui,sans-serif" font-size="11" text-anchor="middle" fill="${esc(textFill)}">${esc(n.name)}</text>` +
      `</g>`,
    );
  }

  const legend = includeLegend
    ? `<text x="16" y="22" font-family="system-ui,sans-serif" font-size="12" font-weight="600" fill="${esc(palette.label)}">Explorer Visualizer (${nodes.length} nodes)</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${esc(palette.background)}"/>${wires.join('')}${shapes.join('')}${legend}</svg>`;
}
