import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import './FloatingStartIcons.css';

export interface FloatingShortcutItem {
  id: string;
  label: string;
  icon: string;
  onClick?: () => void;
}

interface FloatingStartIconsProps {
  items: FloatingShortcutItem[];
}

interface PhysicsBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gx: number;
  gy: number;
  drag: number; // per-60Hz-frame damping factor (0.985..0.996)
  restitution: number; // wall bounce factor (0.66..0.82)
  nextResetAt: number; // ms timestamp (performance.now basis)
}

interface Sample {
  x: number;
  y: number;
  t: number;
}

const ICON_SIZE = 36;
const GRAVITY_MIN = 3.5; // px/s^2 (gentle slow float)
const GRAVITY_MAX = 15.0; // px/s^2 (soft medium drift — never frantic)
const RESET_MIN_MS = 15_000; // 15 seconds
const RESET_MAX_MS = 30_000; // 30 seconds
const MAX_THROW_SPEED = 900; // px/s
const DRAG_THRESHOLD_PX = 6;

const randRange = (min: number, max: number) => min + Math.random() * (max - min);

// Picks a random point along any of the 4 boundary walls (at any angle)
// and aims this icon's gentle gravity vector toward it independently.
function assignRandomGravity(body: PhysicsBody, width: number, height: number, nowMs: number) {
  let angle = Math.random() * Math.PI * 2;
  if (width > ICON_SIZE && height > ICON_SIZE) {
    const maxX = width - ICON_SIZE;
    const maxY = height - ICON_SIZE;
    const wall = Math.floor(Math.random() * 4);
    const tx = wall === 0 ? 0 : wall === 1 ? maxX : Math.random() * maxX;
    const ty = wall === 2 ? 0 : wall === 3 ? maxY : Math.random() * maxY;
    const dx = tx - body.x;
    const dy = ty - body.y;
    if (dx * dx + dy * dy > 16) {
      angle = Math.atan2(dy, dx);
    }
  }
  const magnitude = randRange(GRAVITY_MIN, GRAVITY_MAX);
  body.gx = Math.cos(angle) * magnitude;
  body.gy = Math.sin(angle) * magnitude;
  body.nextResetAt = nowMs + randRange(RESET_MIN_MS, RESET_MAX_MS);
}

function createInitialBodies(count: number, width: number, height: number, nowMs: number): PhysicsBody[] {
  const maxX = Math.max(0, width - ICON_SIZE);
  const maxY = Math.max(0, height - ICON_SIZE);
  const cx = maxX / 2;
  const cy = maxY / 2;
  const radius = Math.min(Math.max(76, Math.min(width, height) * 0.28), 165);

  const bodies: PhysicsBody[] = [];
  for (let i = 0; i < count; i++) {
    const theta = (i / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
    const x = Math.min(maxX, Math.max(0, cx + Math.cos(theta) * radius));
    const y = Math.min(maxY, Math.max(0, cy + Math.sin(theta) * radius));
    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed = randRange(6, 18);

    const body: PhysicsBody = {
      x,
      y,
      vx: Math.cos(driftAngle) * driftSpeed,
      vy: Math.sin(driftAngle) * driftSpeed,
      gx: 0,
      gy: 0,
      drag: randRange(0.986, 0.995),
      restitution: randRange(0.68, 0.82),
      nextResetAt: nowMs,
    };
    assignRandomGravity(body, width, height, nowMs);
    bodies.push(body);
  }
  return bodies;
}

type TipPlacement = {
  v: 'top' | 'bottom';
  h: 'left' | 'center' | 'right';
};

export const FloatingStartIcons: React.FC<FloatingStartIconsProps> = ({ items }) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const bodiesRef = useRef<PhysicsBody[]>([]);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const dragRef = useRef<{
    index: number;
    pointerId: number;
    startX: number;
    startY: number;
    grabOffsetX: number;
    grabOffsetY: number;
    moved: boolean;
    samples: Sample[];
  } | null>(null);

  const [activeTip, setActiveTip] = useState<{ id: string; placement: TipPlacement } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const computePlacement = (index: number): TipPlacement => {
    const body = bodiesRef.current[index];
    const { width } = sizeRef.current;
    if (!body || width <= 0) return { v: 'top', h: 'center' };
    const v: 'top' | 'bottom' = body.y < 48 ? 'bottom' : 'top';
    let h: 'left' | 'center' | 'right' = 'center';
    if (body.x < 68) {
      h = 'left';
    } else if (body.x + ICON_SIZE > width - 68) {
      h = 'right';
    }
    return { v, h };
  };

  const showTipFor = (index: number, id: string) => {
    setActiveTip({ id, placement: computePlacement(index) });
  };

  const hideTipFor = (id: string) => {
    setActiveTip((prev) => (prev && prev.id === id ? null : prev));
  };

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer || items.length === 0) return;

    const applyTransform = (idx: number, b: PhysicsBody) => {
      const el = nodeRefs.current[idx];
      if (el) {
        el.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0)`;
      }
    };

    const rect = layer.getBoundingClientRect();
    sizeRef.current = { width: rect.width, height: rect.height };
    const nowInit = performance.now();
    bodiesRef.current = createInitialBodies(items.length, rect.width, rect.height, nowInit);
    bodiesRef.current.forEach((b, idx) => applyTransform(idx, b));

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = entry.contentRect.width;
      const h = entry.contentRect.height;
      sizeRef.current = { width: w, height: h };
      const maxX = Math.max(0, w - ICON_SIZE);
      const maxY = Math.max(0, h - ICON_SIZE);
      bodiesRef.current.forEach((b, idx) => {
        if (b.x > maxX) b.x = maxX;
        if (b.y > maxY) b.y = maxY;
        applyTransform(idx, b);
      });
    });
    ro.observe(layer);

    if (reducedMotion) {
      return () => {
        ro.disconnect();
      };
    }

    let rafId = 0;
    let lastTs = performance.now();
    let paused = document.hidden;

    const step = (now: number) => {
      if (paused) {
        rafId = 0;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const bodies = bodiesRef.current;
      const { width, height } = sizeRef.current;
      const maxX = Math.max(0, width - ICON_SIZE);
      const maxY = Math.max(0, height - ICON_SIZE);
      const dragIdx = dragRef.current?.moved ? dragRef.current.index : -1;

      // Integrate each icon with its own random gravity, drag, and 4-wall bounds
      for (let i = 0; i < bodies.length; i++) {
        if (i === dragIdx) continue;
        const b = bodies[i]!;

        if (now >= b.nextResetAt) {
          assignRandomGravity(b, width, height, now);
        }

        b.vx += b.gx * dt;
        b.vy += b.gy * dt;

        const damping = Math.pow(b.drag, dt * 60);
        b.vx *= damping;
        b.vy *= damping;

        const speed = Math.hypot(b.vx, b.vy);
        if (speed > MAX_THROW_SPEED) {
          const s = MAX_THROW_SPEED / speed;
          b.vx *= s;
          b.vy *= s;
        }

        b.x += b.vx * dt;
        b.y += b.vy * dt;

        if (b.x <= 0) {
          b.x = 0;
          b.vx = Math.abs(b.vx) * b.restitution;
        } else if (b.x >= maxX) {
          b.x = maxX;
          b.vx = -Math.abs(b.vx) * b.restitution;
        }

        if (b.y <= 0) {
          b.y = 0;
          b.vy = Math.abs(b.vy) * b.restitution;
        } else if (b.y >= maxY) {
          b.y = maxY;
          b.vy = -Math.abs(b.vy) * b.restitution;
        }
      }

      // Lightweight soft icon-to-icon elastic separation (only 10 pairs for 5 icons)
      const minDist = ICON_SIZE + 4;
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) {
          const a = bodies[i]!;
          const b = bodies[j]!;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = dx * dx + dy * dy;
          if (distSq > 0.01 && distSq < minDist * minDist) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = (minDist - dist) * 0.5;

            if (i !== dragIdx) {
              a.x = Math.min(maxX, Math.max(0, a.x - nx * overlap));
              a.y = Math.min(maxY, Math.max(0, a.y - ny * overlap));
            }
            if (j !== dragIdx) {
              b.x = Math.min(maxX, Math.max(0, b.x + nx * overlap));
              b.y = Math.min(maxY, Math.max(0, b.y + ny * overlap));
            }

            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const velAlongNormal = rvx * nx + rvy * ny;
            if (velAlongNormal < 0) {
              const e = (a.restitution + b.restitution) * 0.5;
              const impulse = (-(1 + e) * velAlongNormal) * 0.5;
              if (i !== dragIdx) {
                a.vx -= impulse * nx;
                a.vy -= impulse * ny;
              }
              if (j !== dragIdx) {
                b.vx += impulse * nx;
                b.vy += impulse * ny;
              }
            }
          }
        }
      }

      for (let i = 0; i < bodies.length; i++) {
        applyTransform(i, bodies[i]!);
      }

      rafId = window.requestAnimationFrame(step);
    };

    const onVisibilityChange = () => {
      paused = document.hidden;
      if (!paused && rafId === 0) {
        lastTs = performance.now();
        rafId = window.requestAnimationFrame(step);
      } else if (paused && rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!paused) {
      rafId = window.requestAnimationFrame(step);
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      ro.disconnect();
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [items.length]);

  const handlePointerDown = (index: number, item: FloatingShortcutItem, e: React.PointerEvent<HTMLDivElement>) => {
    const layer = layerRef.current;
    const body = bodiesRef.current[index];
    if (!layer || !body) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    e.stopPropagation();
    const layerRect = layer.getBoundingClientRect();
    const px = e.clientX - layerRect.left;
    const py = e.clientY - layerRect.top;

    dragRef.current = {
      index,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      grabOffsetX: px - body.x,
      grabOffsetY: py - body.y,
      moved: false,
      samples: [{ x: px, y: py, t: e.timeStamp }],
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture issues
    }

    // Show (i) label tooltip on touch/press
    showTipFor(index, item.id);
  };

  const handlePointerMove = (index: number, e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const layer = layerRef.current;
    const body = bodiesRef.current[index];
    if (!drag || drag.index !== index || drag.pointerId !== e.pointerId || !layer || !body) return;

    if (!drag.moved) {
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (dist >= DRAG_THRESHOLD_PX) {
        drag.moved = true;
        setDraggingId(items[index]?.id ?? null);
      } else {
        return;
      }
    }

    const layerRect = layer.getBoundingClientRect();
    const px = e.clientX - layerRect.left;
    const py = e.clientY - layerRect.top;
    const maxX = Math.max(0, sizeRef.current.width - ICON_SIZE);
    const maxY = Math.max(0, sizeRef.current.height - ICON_SIZE);

    body.x = Math.min(maxX, Math.max(0, px - drag.grabOffsetX));
    body.y = Math.min(maxY, Math.max(0, py - drag.grabOffsetY));
    body.vx = 0;
    body.vy = 0;

    const el = nodeRefs.current[index];
    if (el) {
      el.style.transform = `translate3d(${body.x.toFixed(1)}px, ${body.y.toFixed(1)}px, 0)`;
    }

    // Flip (i) tooltip only when crossing an edge threshold so it stays unclipped without churn
    const nextPlacement = computePlacement(index);
    const id = items[index]?.id;
    if (id) {
      setActiveTip((prev) => {
        if (!prev || prev.id !== id) return prev;
        if (prev.placement.v === nextPlacement.v && prev.placement.h === nextPlacement.h) {
          return prev;
        }
        return { id, placement: nextPlacement };
      });
    }

    const samples = drag.samples;
    samples.push({ x: px, y: py, t: e.timeStamp });
    if (samples.length > 6) samples.shift();
  };

  const finishPointer = (
    index: number,
    item: FloatingShortcutItem,
    e: React.PointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const drag = dragRef.current;
    const body = bodiesRef.current[index];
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
    dragRef.current = null;
    setDraggingId(null);

    if (e.pointerType !== 'mouse') {
      hideTipFor(item.id);
    }

    if (cancelled) return;

    if (!wasDragged) {
      item.onClick?.();
      return;
    }

    if (body && samples.length >= 2) {
      const last = samples[samples.length - 1]!;
      // Find a sample ~60-110ms earlier for smooth throw velocity
      let first = samples[0]!;
      for (let i = samples.length - 2; i >= 0; i--) {
        first = samples[i]!;
        if (last.t - first.t >= 60) break;
      }
      const dtSec = (last.t - first.t) / 1000;
      if (dtSec > 0.008) {
        let vx = (last.x - first.x) / dtSec;
        let vy = (last.y - first.y) / dtSec;
        const speed = Math.hypot(vx, vy);
        if (speed > MAX_THROW_SPEED) {
          const s = MAX_THROW_SPEED / speed;
          vx *= s;
          vy *= s;
        }
        body.vx = vx;
        body.vy = vy;
      }
    }
  };

  return (
    <div ref={layerRef} className="ms-start-float-layer">
      {items.map((item, idx) => {
        const tipVisible = activeTip?.id === item.id;
        const placement = activeTip?.id === item.id ? activeTip.placement : { v: 'top', h: 'center' };
        const isDragging = draggingId === item.id;

        return (
          <div
            key={item.id}
            ref={(el) => {
              nodeRefs.current[idx] = el;
            }}
            className={`ms-start-float-node${isDragging ? ' is-dragging' : ''}`}
            style={tipVisible || isDragging ? { zIndex: 6 } : undefined}
            onPointerDown={(e) => handlePointerDown(idx, item, e)}
            onPointerMove={(e) => handlePointerMove(idx, e)}
            onPointerUp={(e) => finishPointer(idx, item, e, false)}
            onPointerCancel={(e) => finishPointer(idx, item, e, true)}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') showTipFor(idx, item.id);
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') hideTipFor(item.id);
            }}
          >
            <button
              type="button"
              className="ms-start-float-btn"
              aria-label={item.label}
              onFocus={() => showTipFor(idx, item.id)}
              onBlur={() => hideTipFor(item.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  item.onClick?.();
                }
              }}
            >
              <Icon name={item.icon as Parameters<typeof Icon>[0]['name']} size={20} />
            </button>

            {tipVisible && (
              <div
                className={`ms-start-float-tip ms-start-float-tip--${placement.v} ms-start-float-tip--${placement.h}`}
                role="tooltip"
              >
                <span className="ms-start-float-tip-icon" aria-hidden="true">
                  <Icon name="info" size={12} />
                </span>
                <span>{item.label}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
