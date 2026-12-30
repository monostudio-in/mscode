// Real-world invisible-rope tree physics overlay for pulled-down editor tabs.
// Uses pure Verlet integration + constraint relaxation in mutable refs (zero setState per frame).

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useBackButtonStore } from '@/store/backButtonStore';
import './RopeTabsOverlay.css';

export interface RopeTabItem {
  id: string;
  title: string;
  icon?: string;
  filePath?: string;
  readOnly?: boolean;
  dirty: boolean;
  decoration?: { badge: string; color: string; tooltip?: string } | null;
  titleColor?: string;
}

export interface RopeLivePullSession {
  active: boolean;
  ended: boolean;
  pointerId: number;
  isTouch: boolean;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  samples: { x: number; y: number; t: number }[];
}

export interface RopeTabsOverlayProps {
  tabs: RopeTabItem[];
  activeTabId: string | null;
  showIcons: boolean;
  /** Top edge y coordinate where tabs sit inside the real tab bar */
  barTopY: number;
  /** Real horizontal bounds of the tab bar on screen */
  barLeftX: number;
  barWidth: number;
  /** Initial tab index closest to the pull-down gesture */
  initialPullIndex: number;
  /** Initial downward offset from the pull gesture */
  initialPullOffsetY: number;
  /** Shared live pull session updated synchronously by parent window listeners */
  livePullRef?: React.MutableRefObject<RopeLivePullSession | null>;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string, e: React.MouseEvent) => void;
  onDismiss: () => void;
}

interface RopeNode {
  id: string;
  x: number;
  y: number;
  px: number; // previous x (Verlet velocity)
  py: number; // previous y
  homeX: number; // resting top-bar slot center x
  homeY: number; // resting top-bar slot top y
  w: number;
  h: number;
  released: boolean; // false = lightly seated in top bar, true = pulled out into hanging tree
  invMass: number;
  tilt: number; // degrees
  gx: number; // per-node gentle gravity x (px/s^2)
  gy: number; // per-node gentle gravity y (px/s^2)
  targetGx: number;
  targetGy: number;
  nextGravShiftAt: number; // shifts every 3-5 seconds
  drag: number; // air damping per 60Hz frame
  restitution: number; // wall bounce factor
}

interface RopeConstraint {
  a: number;
  b: number;
  restLen: number;
  stiffness: number;
  /** Tree branch constraints pull softly once both/either ends release */
  isBranch: boolean;
}

interface Sample {
  x: number;
  y: number;
  t: number;
}

const TAB_HEIGHT = 34;
const DEFAULT_TAB_W = 128;
const GRAV_SHIFT_MIN_MS = 3000;
const GRAV_SHIFT_MAX_MS = 5000;
const GRAV_MAG_MIN = 38; // gentle buoyant pull so tabs drift & hang naturally
const GRAV_MAG_MAX = 115;
const BREAK_FREE_STRETCH = 22; // elastic px stretch beyond rest before a seated tab pops free
const MAX_THROW_SPEED = 640; // calm max throw speed for floating tab nudges
const MAX_INITIAL_PULL_SPEED = 960; // livelier cap when flicking down from the top bar
const THROW_GAIN = 0.42; // scales raw finger flick so small nudges stay gentle
const INITIAL_PULL_THROW_GAIN = 0.78; // momentum-proportional cascade on initial pull-down
const MIN_RELEASE_SPEED = 90; // below this, releasing sets the tab calmly in place
const SWIPE_UP_MIN_DY = -58; // px upward required for fast swipe-up dismiss
const SWIPE_UP_BG_SPEED = -420; // px/s upward speed on background to retract
const SWIPE_UP_TAB_SPEED = -540; // px/s upward speed on a tab to retract
const DRAG_THRESHOLD_PX = 7;

const randRange = (min: number, max: number) => min + Math.random() * (max - min);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function estimateTabWidth(title: string): number {
  return clamp(Math.round(title.length * 6.9 + 52), 92, 160);
}

function assignNextGravity(node: RopeNode, nowMs: number) {
  // Subtle shifting gravity at any angle (with a light downward bias so hanging tree feels real)
  const rawAngle = Math.random() * Math.PI * 2;
  const gx = Math.cos(rawAngle);
  const gy = Math.sin(rawAngle) * 0.85 + 0.35;
  const len = Math.hypot(gx, gy) || 1;
  const mag = randRange(GRAV_MAG_MIN, GRAV_MAG_MAX);
  node.targetGx = (gx / len) * mag;
  node.targetGy = (gy / len) * mag;
  node.nextGravShiftAt = nowMs + randRange(GRAV_SHIFT_MIN_MS, GRAV_SHIFT_MAX_MS);
}

// Build a non-rail branching rope tree so one tab can carry 2-4 hanging child tabs
// stretching both left and right, while sequential links cascade progressively across 20+ tabs.
function buildRopeGraph(nodes: RopeNode[]): RopeConstraint[] {
  const n = nodes.length;
  const edges: RopeConstraint[] = [];
  if (n <= 1) return edges;

  const added = new Set<string>();
  const addEdge = (a: number, b: number, restLen: number, stiffness: number, isBranch: boolean) => {
    if (a < 0 || b < 0 || a >= n || b >= n || a === b) return;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (added.has(key)) return;
    added.add(key);
    edges.push({ a, b, restLen, stiffness, isBranch });
  };

  // 1. Elastic neighboring chain so pulling any tab stretches & snaps neighbors out smoothly
  for (let i = 0; i < n - 1; i++) {
    const restLen = randRange(68, 108);
    addEdge(i, i + 1, restLen, 0.24, false);
  }

  // 2. Branching elastic tree cords (every hub anchors 2-4 child nodes branching left & right)
  for (let hub = 0; hub < n; hub += 3) {
    const childOffsets = [-2, -1, 1, 2, 3];
    for (const off of childOffsets) {
      const child = hub + off;
      if (child < 0 || child >= n || child === hub) continue;
      // Some siblings intentionally share nearly the same rope length for natural clusters
      const sharedTier = Math.abs(off) <= 1 ? randRange(60, 86) : randRange(98, 140);
      addEdge(hub, child, sharedTier, 0.16, true);
    }
  }

  return edges;
}

export const RopeTabsOverlay: React.FC<RopeTabsOverlayProps> = ({
  tabs,
  activeTabId,
  showIcons,
  barTopY,
  barLeftX,
  barWidth,
  initialPullIndex,
  initialPullOffsetY,
  livePullRef,
  onSelectTab,
  onCloseTab,
  onDismiss,
}) => {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const nodesRef = useRef<RopeNode[]>([]);
  const edgesRef = useRef<RopeConstraint[]>([]);
  const boundsRef = useRef<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 390,
    h: typeof window !== 'undefined' ? window.innerHeight : 844,
  });

  const dragRef = useRef<{
    index: number;
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
    samples: Sample[];
  } | null>(null);

  const bgSwipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    samples: Sample[];
  } | null>(null);

  const initialGrabOffsetRef = useRef<{ index: number; offsetX: number; offsetY: number } | null>(null);
  const initialDraggingIdRef = useRef<string | null>(null);

  const retractRef = useRef<{
    active: boolean;
    side: 'left' | 'right';
    startedAt: number;
    pendingTabId: string | null;
    done: boolean;
    /** Snapshot of starting state per node index for silky-smooth, zero-snag return */
    origins: { x: number; y: number; tilt: number; delayMs: number; durMs: number; arcX: number }[];
  }>({ active: false, side: 'left', startedAt: 0, pendingTabId: null, done: false, origins: [] });

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [isRetracting, setIsRetracting] = useState(false);

  const onSelectTabRef = useRef(onSelectTab);
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onSelectTabRef.current = onSelectTab;
  }, [onSelectTab]);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  const startRetract = useCallback((preferredSide?: 'left' | 'right', selectTabId?: string | null) => {
    if (retractRef.current.active) return;
    const side = preferredSide ?? (Math.random() < 0.5 ? 'left' : 'right');
    const nodes = nodesRef.current;
    const count = Math.max(1, nodes.length - 1);
    const maxTotalStagger = Math.min(180, Math.max(70, nodes.length * 10));

    // Pre-compute a natural staggered return path for every node:
    // tabs closest to the pulled side lead the way while trailing tabs arc gently behind
    const origins = nodes.map((n, idx) => {
      const distFromHome = Math.hypot(n.homeX - n.x, n.homeY - n.y);
      const orderFactor = side === 'left' ? idx / count : (count - idx) / count;
      const isVisibleOut = n.released || distFromHome > 12;
      const delayMs = isVisibleOut ? orderFactor * maxTotalStagger : 0;
      const durMs = isVisibleOut
        ? clamp(270 + distFromHome * 0.28, 280, 440)
        : 160;
      // Subtle sideways curve mimicking a rope sweeping tabs inward without hitting walls or jamming
      const arcDir = side === 'left' ? -1 : 1;
      const arcX = isVisibleOut ? arcDir * clamp(distFromHome * 0.14, 6, 36) : 0;
      return { x: n.x, y: n.y, tilt: n.tilt, delayMs, durMs, arcX };
    });

    retractRef.current = {
      active: true,
      side,
      startedAt: performance.now(),
      pendingTabId: selectTabId ?? null,
      done: false,
      origins,
    };
    setDraggingId(null);
    dragRef.current = null;
    setIsRetracting(true);
  }, []);

  // Hardware back button retracts cleanly with the rope yank
  useEffect(() => {
    const handlerId = 'rope-tabs-overlay-back';
    useBackButtonStore.getState().push(handlerId, () => {
      startRetract();
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(handlerId);
    };
  }, [startRetract]);

  // Initialize or reconcile physics bodies when tabs list changes
  useEffect(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    boundsRef.current = { w, h };
    const now = performance.now();

    const existing = new Map(nodesRef.current.map((n) => [n.id, n]));
    const count = tabs.length;
    const safeBarLeft = clamp(barLeftX, 8, Math.max(8, w - 120));
    const safeBarW = Math.max(120, Math.min(barWidth || w - 16, w - safeBarLeft - 8));
    const safeTopY = clamp(barTopY, 6, Math.max(6, h - 180));

    // Spread resting home positions across the tab bar (tabs beyond viewport peek gracefully at the edge)
    const nodes: RopeNode[] = tabs.map((tab, i) => {
      const prev = existing.get(tab.id);
      const tabW = estimateTabWidth(tab.title || DEFAULT_TAB_W.toString());
      const frac = count <= 1 ? 0.5 : i / (count - 1);
      const homeX = safeBarLeft + frac * Math.max(0, safeBarW - tabW) + tabW / 2;
      const homeY = safeTopY;

      if (prev) {
        prev.homeX = homeX;
        prev.homeY = homeY;
        prev.w = tabW;
        return prev;
      }

      const node: RopeNode = {
        id: tab.id,
        x: homeX,
        y: homeY,
        px: homeX,
        py: homeY,
        homeX,
        homeY,
        w: tabW,
        h: TAB_HEIGHT,
        released: false,
        invMass: randRange(0.85, 1.18),
        tilt: 0,
        gx: 0,
        gy: 45,
        targetGx: 0,
        targetGy: 45,
        nextGravShiftAt: now,
        drag: randRange(0.935, 0.958),
        restitution: randRange(0.45, 0.62),
      };
      assignNextGravity(node, now);
      node.gx = node.targetGx;
      node.gy = node.targetGy;
      return node;
    });

    // On first mount: either hand off directly into the live held finger/pointer
    // so tabs peel out slowly under the user's thumb, OR apply a gentle fallback drop.
    if (existing.size === 0 && nodes.length > 0) {
      const pullIdx = clamp(initialPullIndex, 0, nodes.length - 1);
      const grabbed = nodes[pullIdx]!;
      const livePull = livePullRef?.current;

      if (livePull && livePull.active) {
        grabbed.released = true;
        const deltaX = (livePull.clientX - livePull.startX) * 0.7;
        const deltaY = Math.max(0, livePull.clientY - livePull.startY);
        const startOffsetX = clamp(livePull.startX - grabbed.homeX, -grabbed.w * 0.5, grabbed.w * 0.5);
        const startOffsetY = clamp(livePull.startY - grabbed.homeY, 0, TAB_HEIGHT);
        grabbed.x = clamp(grabbed.homeX + deltaX, grabbed.w / 2 + 8, w - grabbed.w / 2 - 8);
        grabbed.y = clamp(grabbed.homeY + deltaY, grabbed.homeY, h - grabbed.h - 14);
        grabbed.px = grabbed.x;
        grabbed.py = grabbed.y;
        initialGrabOffsetRef.current = { index: pullIdx, offsetX: startOffsetX, offsetY: startOffsetY };
      } else {
        const pullDist = clamp(initialPullOffsetY * 1.4, 72, Math.min(200, h * 0.25));
        const initialRevealRadius = Math.min(3, Math.max(1, Math.floor(nodes.length * 0.18)));

        for (let i = 0; i < nodes.length; i++) {
          const d = Math.abs(i - pullIdx);
          const node = nodes[i]!;
          if (d <= initialRevealRadius) {
            node.released = true;
            const falloff = Math.exp(-(d * d) / Math.max(2, initialRevealRadius * 1.3));
            const startDrop = Math.max(14, pullDist * falloff);
            const spreadX = (i - pullIdx) * randRange(18, 32);
            node.x = clamp(node.homeX + spreadX, node.w / 2 + 8, w - node.w / 2 - 8);
            node.y = clamp(node.homeY + startDrop, node.homeY, h - node.h - 40);
            node.px = node.x;
            node.py = node.y - falloff * 2.2;
          } else if (d <= initialRevealRadius + 2) {
            node.y = node.homeY + randRange(10, 22);
            node.py = node.y;
          }
        }
      }
    }

    const prevIds = nodesRef.current.map((n) => n.id).join('\0');
    const nextIds = nodes.map((n) => n.id).join('\0');
    nodesRef.current = nodes;
    if (prevIds !== nextIds || edgesRef.current.length === 0) {
      edgesRef.current = buildRopeGraph(nodes);
    }

    // Apply initial transforms immediately so no tab flashes at (0, 0) on first paint
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      const el = nodeRefs.current[i];
      if (!el) continue;
      el.style.width = `${n.w}px`;
      el.style.transform = `translate3d(${(n.x - n.w / 2).toFixed(1)}px, ${n.y.toFixed(1)}px, 0) rotate(${n.tilt.toFixed(2)}deg)`;
    }
  }, [tabs, barTopY, barLeftX, barWidth, initialPullIndex, initialPullOffsetY, livePullRef]);

  const computeVelocity = (samples: Sample[]) => {
    if (samples.length < 2) return { vx: 0, vy: 0 };
    const last = samples[samples.length - 1]!;
    let first = samples[0]!;
    for (let i = samples.length - 2; i >= 0; i--) {
      first = samples[i]!;
      if (last.t - first.t >= 60) break;
    }
    const dtSec = (last.t - first.t) / 1000;
    if (dtSec <= 0.008) return { vx: 0, vy: 0 };
    return {
      vx: (last.x - first.x) / dtSec,
      vy: (last.y - first.y) / dtSec,
    };
  };

  const applyReleaseMomentum = useCallback(
    (node: RopeNode, samples: Sample[], isInitialPull: boolean, startY: number) => {
      const { vx: rawVx, vy: rawVy } = computeVelocity(samples);
      const lastSample = samples[samples.length - 1];
      const totalDy = lastSample ? lastSample.y - startY : 0;

      // Fast upward swipe on a tab retracts all tabs cleanly back into the top bar
      if (
        !isInitialPull &&
        totalDy <= SWIPE_UP_MIN_DY &&
        rawVy <= SWIPE_UP_TAB_SPEED &&
        Math.abs(rawVy) > Math.abs(rawVx) * 1.15
      ) {
        const side = node.x < boundsRef.current.w * 0.5 ? 'left' : 'right';
        startRetract(side);
        return;
      }

      const rawSpeed = Math.hypot(rawVx, rawVy);
      if (rawSpeed < MIN_RELEASE_SPEED) {
        node.px = node.x;
        node.py = node.y;
        return;
      }

      const gain = isInitialPull ? INITIAL_PULL_THROW_GAIN : THROW_GAIN;
      const cap = isInitialPull ? MAX_INITIAL_PULL_SPEED : MAX_THROW_SPEED;
      let vx = rawVx * gain;
      let vy = rawVy * gain;
      const speed = Math.hypot(vx, vy);
      if (speed > cap) {
        const s = cap / speed;
        vx *= s;
        vy *= s;
      }
      node.px = node.x - vx * 0.0166;
      node.py = node.y - vy * 0.0166;

      // Strong fast downward pull-down releases a proportionate wave of extra tabs
      if (isInitialPull && vy > 220) {
        const momentumRatio = clamp((vy - 200) / 560, 0, 1);
        const nodes = nodesRef.current;
        const extraRadius = Math.round(1 + momentumRatio * Math.min(8, Math.floor(nodes.length * 0.45)));
        const dragIdx = nodes.indexOf(node);
        for (let i = 0; i < nodes.length; i++) {
          const distIdx = Math.abs(i - dragIdx);
          if (distIdx === 0 || distIdx > extraRadius) continue;
          const nb = nodes[i]!;
          if (!nb.released) nb.released = true;
          const wave = Math.max(0.2, 1 - distIdx / (extraRadius + 1));
          const pushY = vy * wave * 0.55 * 0.0166;
          nb.py = Math.min(nb.py, nb.y - pushY);
        }
      }
    },
    [startRetract],
  );

  // Main real-world Verlet rope-tree physics loop (zero React re-renders per frame)
  useEffect(() => {
    const applyNodeTransform = (idx: number, n: RopeNode, opacity = 1, scale = 1) => {
      const el = nodeRefs.current[idx];
      if (!el) return;
      const left = n.x - n.w / 2;
      el.style.width = `${n.w}px`;
      el.style.transform =
        scale === 1
          ? `translate3d(${left.toFixed(1)}px, ${n.y.toFixed(1)}px, 0) rotate(${n.tilt.toFixed(2)}deg)`
          : `translate3d(${left.toFixed(1)}px, ${n.y.toFixed(1)}px, 0) rotate(${n.tilt.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      el.style.opacity = opacity >= 0.999 ? '1' : opacity.toFixed(3);
    };

    const onResize = () => {
      boundsRef.current = { w: window.innerWidth, h: window.innerHeight };
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let lastTs = performance.now();
    let paused = document.hidden;

    const tick = (now: number) => {
      if (paused) {
        rafId = 0;
        return;
      }

      const dt = Math.min(0.033, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const nodes = nodesRef.current;
      const edges = edgesRef.current;
      const { w: vw, h: vh } = boundsRef.current;
      const retract = retractRef.current;

      // Read synchronous parent live pull session directly inside the physics loop:
      // zero mount race, zero lost pointerup, zero frozen tab between bar & editor!
      let liveDragIdx = -1;
      const livePull = livePullRef?.current;
      if (!retract.active && livePull && livePull.active && nodes.length > 0) {
        const grab = initialGrabOffsetRef.current ?? {
          index: clamp(initialPullIndex, 0, nodes.length - 1),
          offsetX: 0,
          offsetY: 16,
        };
        const idx = clamp(grab.index, 0, nodes.length - 1);
        const grabbed = nodes[idx]!;
        grabbed.released = true;

        const minX = grabbed.w * 0.5 + 8;
        const maxX = Math.max(minX, vw - grabbed.w * 0.5 - 8);
        const minY = Math.max(6, barTopY);
        const maxY = Math.max(minY, vh - grabbed.h - 14);
        const targetX = clamp(livePull.clientX - grab.offsetX, minX, maxX);
        const targetY = clamp(livePull.clientY - grab.offsetY, minY, maxY);

        grabbed.px = grabbed.x;
        grabbed.py = grabbed.y;
        grabbed.x = targetX;
        grabbed.y = targetY;

        if (livePull.ended) {
          // Consume once immediately so this tab is NEVER stuck even if user lifted in <1 frame
          livePull.active = false;
          initialGrabOffsetRef.current = null;
          if (initialDraggingIdRef.current !== null) {
            initialDraggingIdRef.current = null;
            setDraggingId(null);
          }
          applyReleaseMomentum(grabbed, livePull.samples, true, livePull.startY);
        } else {
          liveDragIdx = idx;
          if (initialDraggingIdRef.current !== grabbed.id) {
            initialDraggingIdRef.current = grabbed.id;
            setDraggingId(grabbed.id);
          }
        }
      }

      const dragIdx = liveDragIdx >= 0 ? liveDragIdx : (dragRef.current?.moved ? dragRef.current.index : -1);

      // Smooth, snag-free staggered retract — bypasses jamming constraints & collisions completely
      if (retract.active) {
        const elapsed = now - retract.startedAt;
        let allDone = true;

        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i]!;
          const o = retract.origins[i];
          if (!o) {
            applyNodeTransform(i, n, 0, 0.92);
            continue;
          }

          const localElapsed = elapsed - o.delayMs;
          const rawT = clamp(localElapsed / o.durMs, 0, 1);
          if (rawT < 1) allDone = false;

          // Smooth anticipation-free cubic ease-in-out glide (fast start yank, soft natural landing)
          const ease = rawT < 0.5
            ? 2 * rawT * rawT
            : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
          // Gentle curved arc mimicking a rope pulling tabs back in from the side
          const arcBell = Math.sin(rawT * Math.PI);

          const prevX = n.x;
          n.x = o.x + (n.homeX - o.x) * ease + o.arcX * arcBell;
          n.y = o.y + (n.homeY - o.y) * ease;
          n.px = prevX;
          n.py = n.y;
          // Subtle swing as the tab glides home, settling dead flat inside the top bar
          const swingTilt = clamp((n.x - prevX) * 0.75, -10, 10) * (1 - rawT);
          n.tilt = o.tilt * (1 - ease) + swingTilt;

          // Tuck gently into the tab bar on the final 30% of travel
          const fadeT = clamp((rawT - 0.68) / 0.32, 0, 1);
          const opacity = 1 - fadeT;
          const scale = 1 - fadeT * 0.08;
          applyNodeTransform(i, n, opacity, scale);
        }

        if (allDone && !retract.done) {
          retract.done = true;
          const selectId = retract.pendingTabId;
          if (selectId) {
            onSelectTabRef.current(selectId);
          }
          onDismissRef.current();
          return;
        }

        rafId = window.requestAnimationFrame(tick);
        return;
      }

      // 1. Verlet integration + 3-5s random shifting gravity
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!;
        if (i === dragIdx) continue;

        if (!n.released) {
          // Gently keep un-pulled tabs seated/peeking in the top bar
          const dyHome = n.homeY - n.y;
          const vx = (n.x - n.px) * 0.82;
          const vy = (n.y - n.py) * 0.82;
          n.px = n.x;
          n.py = n.y;
          n.x += vx + (n.homeX - n.x) * 18 * dt * dt;
          n.y += vy + dyHome * 18 * dt * dt;
          n.tilt *= 0.8;
          continue;
        }

        if (now >= n.nextGravShiftAt) {
          assignNextGravity(n, now);
        }

        // Smooth breeze-like transition toward new random gravity vector
        const gLerp = clamp(dt * 2.2, 0, 1);
        n.gx += (n.targetGx - n.gx) * gLerp;
        n.gy += (n.targetGy - n.gy) * gLerp;

        const damp = Math.pow(n.drag, dt * 60);
        const vx = (n.x - n.px) * damp;
        const vy = (n.y - n.py) * damp;
        n.px = n.x;
        n.py = n.y;
        n.x += vx + n.gx * dt * dt;
        n.y += vy + n.gy * dt * dt;

        // Subtle physical tilt reacting to horizontal motion
        const targetTilt = clamp(vx * 1.85, -16, 16);
        n.tilt += (targetTilt - n.tilt) * clamp(dt * 11, 0, 1);
      }

      // 1.5. True elastic Hooke's-law spring recoil (stretches out, then snaps & bounces back)
      const dtSq = dt * dt;
      for (let eIdx = 0; eIdx < edges.length; eIdx++) {
        const e = edges[eIdx]!;
        const a = nodes[e.a];
        const b = nodes[e.b];
        if (!a || !b) continue;

        const aActive = a.released || e.a === dragIdx;
        const bActive = b.released || e.b === dragIdx;
        if (!aActive && !bActive) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        if (dist <= e.restLen) continue;

        const stretch = Math.min(dist - e.restLen, 260);
        // Cascading release: stretching an elastic cord past threshold pops seated neighbors free
        if (stretch > BREAK_FREE_STRETCH) {
          if (aActive && !b.released) {
            b.released = true;
          } else if (bActive && !a.released) {
            a.released = true;
          }
        }

        const nx = dx / dist;
        const ny = dy / dist;
        const springK = e.isBranch ? 12 : 21;
        const accel = springK * stretch * dtSq;
        const wA = e.a === dragIdx ? 0 : a.invMass;
        const wB = e.b === dragIdx ? 0 : b.invMass;
        const wSum = wA + wB;
        if (wSum > 0) {
          // Adding force into Verlet position (without overwriting px/py) stores genuine rebound momentum
          a.x += nx * accel * (wA / wSum);
          a.y += ny * accel * (wA / wSum);
          b.x -= nx * accel * (wB / wSum);
          b.y -= ny * accel * (wB / wSum);
        }
      }

      // 2. Soft overstretch limit + collisions + wall bounce (2 iters preserves bouncy elasticity)
      for (let iter = 0; iter < 2; iter++) {
        for (let eIdx = 0; eIdx < edges.length; eIdx++) {
          const e = edges[eIdx]!;
          const a = nodes[e.a];
          const b = nodes[e.b];
          if (!a || !b) continue;

          // If neither end is released and neither is dragged, skip
          const aActive = a.released || e.a === dragIdx;
          const bActive = b.released || e.b === dragIdx;
          if (!aActive && !bActive) continue;

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.001;

          // Only apply hard limit beyond 1.48x rest length so visible rubbery stretch stays lively
          const softMaxLen = e.restLen * 1.48;
          if (dist > softMaxLen) {
            const diff = (dist - softMaxLen) / dist;
            const wA = e.a === dragIdx ? 0 : a.invMass;
            const wB = e.b === dragIdx ? 0 : b.invMass;
            const wSum = wA + wB;
            if (wSum > 0) {
              const corrX = dx * diff * e.stiffness;
              const corrY = dy * diff * e.stiffness;
              a.x += corrX * (wA / wSum);
              a.y += corrY * (wA / wSum);
              b.x -= corrX * (wB / wSum);
              b.y -= corrY * (wB / wSum);
            }
          }
        }

        // 3. Soft tab-to-tab collisions ("dhakka dhukki")
        const padX = 8;
        const padY = 8;
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i]!;
          if (!a.released && i !== dragIdx) continue;
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j]!;
            if (!b.released && j !== dragIdx) continue;

            const overlapX = (a.w + b.w) * 0.5 + padX - Math.abs(b.x - a.x);
            const overlapY = (a.h + b.h) * 0.5 + padY - Math.abs(b.y - a.y);
            if (overlapX > 0 && overlapY > 0) {
              const wA = i === dragIdx ? 0 : 0.5;
              const wB = j === dragIdx ? 0 : 0.5;
              const sum = wA + wB;
              if (sum <= 0) continue;

              if (overlapX < overlapY) {
                const sign = b.x >= a.x ? 1 : -1;
                const push = overlapX * 0.65;
                a.x -= sign * push * (wA / sum);
                b.x += sign * push * (wB / sum);
              } else {
                const sign = b.y >= a.y ? 1 : -1;
                const push = overlapY * 0.65;
                a.y -= sign * push * (wA / sum);
                b.y += sign * push * (wB / sum);
              }
            }
          }
        }

        // 4. Four-wall momentum boundary bounce
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i]!;
          if (!n.released && i !== dragIdx) continue;
          const minX = n.w * 0.5 + 8;
          const maxX = Math.max(minX, vw - n.w * 0.5 - 8);
          const minY = Math.max(6, barTopY);
          const maxY = Math.max(minY, vh - n.h - 14);

          if (n.x < minX) {
            const vx = n.x - n.px;
            n.x = minX;
            n.px = n.x + vx * n.restitution;
          } else if (n.x > maxX) {
            const vx = n.x - n.px;
            n.x = maxX;
            n.px = n.x + vx * n.restitution;
          }

          if (n.y < minY) {
            const vy = n.y - n.py;
            n.y = minY;
            n.py = n.y + vy * n.restitution;
          } else if (n.y > maxY) {
            const vy = n.y - n.py;
            n.y = maxY;
            n.py = n.y + vy * n.restitution;
          }
        }
      }

      // 5. Render direct DOM transforms (zero React re-renders!)
      for (let i = 0; i < nodes.length; i++) {
        applyNodeTransform(i, nodes[i]!);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibilityChange = () => {
      paused = document.hidden;
      if (!paused && rafId === 0) {
        lastTs = performance.now();
        rafId = window.requestAnimationFrame(tick);
      } else if (paused && rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!paused) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [barTopY, initialPullIndex, livePullRef, applyReleaseMomentum]);

  const handlePointerDown = (index: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (retractRef.current.active) return;
    if ((e.target as HTMLElement).closest('.ms-rope-tab-close')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    // Ensure any stale initial pull session is immediately unlocked on new interaction
    if (livePullRef?.current) {
      livePullRef.current.active = false;
      livePullRef.current.ended = true;
    }
    initialGrabOffsetRef.current = null;
    initialDraggingIdRef.current = null;

    const node = nodesRef.current[index];
    if (!node) return;
    e.stopPropagation();

    dragRef.current = {
      index,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - node.x,
      offsetY: e.clientY - node.y,
      moved: false,
      samples: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }],
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture issues
    }
  };

  const handlePointerMove = (index: number, e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const node = nodesRef.current[index];
    if (!drag || drag.index !== index || drag.pointerId !== e.pointerId || !node) return;

    if (!drag.moved) {
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (dist >= DRAG_THRESHOLD_PX) {
        drag.moved = true;
        node.released = true;
        setDraggingId(node.id);
      } else {
        return;
      }
    }

    const { w: vw, h: vh } = boundsRef.current;
    const minX = node.w * 0.5 + 8;
    const maxX = Math.max(minX, vw - node.w * 0.5 - 8);
    const minY = Math.max(6, barTopY);
    const maxY = Math.max(minY, vh - node.h - 14);

    node.px = node.x;
    node.py = node.y;
    node.x = clamp(e.clientX - drag.offsetX, minX, maxX);
    node.y = clamp(e.clientY - drag.offsetY, minY, maxY);

    const samples = drag.samples;
    samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (samples.length > 7) samples.shift();
  };

  const finishPointer = (
    index: number,
    tabId: string,
    e: React.PointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const drag = dragRef.current;
    const node = nodesRef.current[index];
    if (!drag || drag.index !== index || drag.pointerId !== e.pointerId) return;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore release issues
    }

    const wasDragged = drag.moved;
    const samples = drag.samples;
    const startY = drag.startY;
    dragRef.current = null;
    setDraggingId(null);

    if (cancelled) return;

    // Tap/click on a tab: rope yanks all tabs back in from the closer side & switches to tab
    if (!wasDragged) {
      const side =
        node && node.x < boundsRef.current.w * 0.5 ? 'left' : 'right';
      startRetract(side, tabId);
      return;
    }

    // Calmed momentum throw OR fast swipe-up retract
    if (node) {
      applyReleaseMomentum(node, samples, false, startY);
    }
  };

  // Background taps do NOT close — only a fast swipe up on the background retracts tabs
  const handleBackgroundPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (retractRef.current.active) return;
    if (e.target !== e.currentTarget) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    bgSwipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      samples: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }],
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture issues
    }
  };

  const handleBackgroundPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const swipe = bgSwipeRef.current;
    if (!swipe || swipe.pointerId !== e.pointerId) return;
    swipe.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (swipe.samples.length > 7) swipe.samples.shift();
  };

  const handleBackgroundPointerUp = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const swipe = bgSwipeRef.current;
    if (!swipe || swipe.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore release issues
    }
    bgSwipeRef.current = null;
    if (cancelled || retractRef.current.active) return;

    const dx = e.clientX - swipe.startX;
    const dy = e.clientY - swipe.startY;
    const { vx, vy } = computeVelocity(swipe.samples);
    if (dy <= SWIPE_UP_MIN_DY && vy <= SWIPE_UP_BG_SPEED && Math.abs(dy) > Math.abs(dx) * 1.15 && Math.abs(vy) > Math.abs(vx)) {
      const side = e.clientX < boundsRef.current.w * 0.5 ? 'left' : 'right';
      startRetract(side);
    }
  };

  return (
    <div
      ref={overlayRef}
      className={`ms-rope-overlay${isRetracting ? ' is-retracting' : ''}`}
      data-mono-keep-focus="true"
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handleBackgroundPointerMove}
      onPointerUp={(e) => handleBackgroundPointerUp(e, false)}
      onPointerCancel={(e) => handleBackgroundPointerUp(e, true)}
    >
      {tabs.map((tab, idx) => {
        const isActive = tab.id === activeTabId;
        const isDragging = tab.id === draggingId;

        return (
          <div
            key={tab.id}
            ref={(el) => {
              nodeRefs.current[idx] = el;
            }}
            className={`ms-rope-node${isActive ? ' is-active' : ''}${isDragging ? ' is-dragging' : ''}`}
            onPointerDown={(e) => handlePointerDown(idx, e)}
            onPointerMove={(e) => handlePointerMove(idx, e)}
            onPointerUp={(e) => finishPointer(idx, tab.id, e, false)}
            onPointerCancel={(e) => finishPointer(idx, tab.id, e, true)}
          >
            <div className="ms-rope-tab-pill">
              {showIcons && (
                tab.icon ? (
                  <Icon
                    name={tab.icon as Parameters<typeof Icon>[0]['name']}
                    size={14}
                    style={{ opacity: 0.85, flexShrink: 0 }}
                  />
                ) : (
                  <FileIcon name={tab.title} isDir={false} />
                )
              )}

              <span
                className="ms-rope-tab-title"
                style={{
                  fontStyle: tab.dirty ? 'italic' : 'normal',
                  color: tab.titleColor ?? (tab.decoration ? tab.decoration.color : undefined),
                }}
              >
                {tab.title}
              </span>

              {tab.readOnly && (
                <Icon name="lock" size={11} style={{ opacity: 0.7, flexShrink: 0 }} />
              )}

              {tab.decoration && (
                <span
                  title={tab.decoration.tooltip}
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    color: tab.decoration.color,
                    flexShrink: 0,
                  }}
                >
                  {tab.decoration.badge}
                </span>
              )}

              <span
                className="ms-rope-tab-close"
                title="Close Tab"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id, e);
                }}
              >
                {tab.dirty ? <span className="ms-rope-dirty-dot" /> : <Icon name="close" size={13} />}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};
