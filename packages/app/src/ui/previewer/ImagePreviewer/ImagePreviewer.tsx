import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fs } from '@/core/fileSystem';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import {
  INITIAL_IMAGE_TRANSFORM,
  MAX_IMAGE_SCALE,
  MIN_IMAGE_SCALE,
  clampPan,
  computeBaseFitSize,
  computeDoubleTapTarget,
  isZoomedIn,
  zoomAtPoint,
  type ImageTransform,
  type Point2D,
  type Size2D,
} from './imageZoomMath';
import './ImagePreviewer.css';

const DOUBLE_TAP_MAX_DELAY_MS = 300;
const DOUBLE_TAP_MAX_DIST_PX = 28;
const TAP_MAX_MOVE_PX = 10;
const ZOOM_STEP_FACTOR = 1.35;

export const ImagePreviewer: React.FC<{ tabId: string; filePath: string }> = ({ filePath }) => {
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [transform, setTransform] = useState<ImageTransform>(INITIAL_IMAGE_TRANSFORM);
  const [animated, setAnimated] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const transformRef = useRef<ImageTransform>(INITIAL_IMAGE_TRANSFORM);
  const naturalSizeRef = useRef<Size2D>({ width: 0, height: 0 });
  const lastTouchDoubleTapAtRef = useRef(0);
  const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setTransformImmediate = useCallback((next: ImageTransform, withAnimation = false) => {
    if (animTimerRef.current) {
      clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
    transformRef.current = next;
    setAnimated(withAnimation);
    setTransform(next);
    if (withAnimation) {
      animTimerRef.current = setTimeout(() => {
        setAnimated(false);
        animTimerRef.current = null;
      }, 240);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
    };
  }, []);

  // Load image and safely revoke blob object URLs on cleanup
  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;

    setImgSrc(null);
    setError(null);
    naturalSizeRef.current = { width: 0, height: 0 };
    setTransformImmediate(INITIAL_IMAGE_TRANSFORM, false);

    const loadImage = async () => {
      try {
        const data = await fs.readFile(filePath);
        if (!alive) return;

        const ext = filePath.split('.').pop()?.toLowerCase();
        const mimeType = ext === 'svg' ? 'image/svg+xml' : `image/${ext || 'png'}`;

        if (typeof data === 'string') {
          setImgSrc(data.startsWith('data:') ? data : `data:${mimeType};base64,${data}`);
        } else {
          const blob = new Blob([data as BlobPart], { type: mimeType });
          objectUrl = URL.createObjectURL(blob);
          setImgSrc(objectUrl);
        }
      } catch (err: any) {
        if (alive) setError(err?.message || String(err));
      }
    };

    void loadImage();

    return () => {
      alive = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [filePath, setTransformImmediate]);

  const getGeometry = useCallback(() => {
    const vp = viewportRef.current;
    const rect = vp?.getBoundingClientRect();
    const viewport: Size2D = rect
      ? { width: Math.max(1, rect.width), height: Math.max(1, rect.height) }
      : { width: 1, height: 1 };
    const imgEl = imgRef.current;
    const baseFit =
      imgEl && imgEl.offsetWidth > 0 && imgEl.offsetHeight > 0
        ? { width: imgEl.offsetWidth, height: imgEl.offsetHeight }
        : computeBaseFitSize(viewport, naturalSizeRef.current);
    return { rect, viewport, baseFit };
  }, []);

  const toOffsetFromCenter = useCallback((clientX: number, clientY: number): Point2D => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: clientX - (rect.left + rect.width / 2),
      y: clientY - (rect.top + rect.height / 2),
    };
  }, []);

  // Re-clamp pan if viewport resizes
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const cur = transformRef.current;
      if (!isZoomedIn(cur.scale)) return;
      const { viewport, baseFit } = getGeometry();
      const clamped = clampPan(cur.tx, cur.ty, cur.scale, viewport, baseFit);
      if (clamped.x !== cur.tx || clamped.y !== cur.ty) {
        setTransformImmediate({ scale: cur.scale, tx: clamped.x, ty: clamped.y }, false);
      }
    });
    ro.observe(vp);
    return () => ro.disconnect();
  }, [getGeometry, setTransformImmediate]);

  // Native non-passive wheel & touch gesture listeners (pinch-zoom, 1-finger pan, double-tap, mouse wheel zoom)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || !imgSrc) return;

    let pinchActive = false;
    let prevPinchDist = 0;
    let prevPinchMid: Point2D = { x: 0, y: 0 };

    let touchPanActive = false;
    let lastTouchPos: Point2D = { x: 0, y: 0 };

    let tapCandidate: { startX: number; startY: number; startAt: number; moved: boolean } | null = null;
    let lastTap: { x: number; y: number; at: number } | null = null;

    const getTouchDistAndMid = (t0: Touch, t1: Touch) => {
      const dx = t1.clientX - t0.clientX;
      const dy = t1.clientY - t0.clientY;
      return {
        dist: Math.hypot(dx, dy),
        mid: {
          x: (t0.clientX + t1.clientX) / 2,
          y: (t0.clientY + t1.clientY) / 2,
        },
      };
    };

    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest('.ms-image-previewer__controls')) return;
      e.preventDefault();

      const { viewport, baseFit } = getGeometry();
      const focal = toOffsetFromCenter(e.clientX, e.clientY);
      const sensitivity = e.ctrlKey ? 0.008 : 0.0022;
      const factor = Math.exp(-e.deltaY * sensitivity);
      const next = zoomAtPoint(
        transformRef.current,
        transformRef.current.scale * factor,
        focal,
        viewport,
        baseFit,
      );
      setTransformImmediate(next, false);
    };

    const onTouchStart = (e: TouchEvent) => {
      if ((e.target as HTMLElement | null)?.closest('.ms-image-previewer__controls')) return;

      if (e.touches.length === 2) {
        e.preventDefault();
        pinchActive = true;
        touchPanActive = false;
        tapCandidate = null;
        const { dist, mid } = getTouchDistAndMid(e.touches[0]!, e.touches[1]!);
        prevPinchDist = Math.max(1, dist);
        prevPinchMid = mid;
      } else if (e.touches.length === 1) {
        const t = e.touches[0]!;
        pinchActive = false;
        lastTouchPos = { x: t.clientX, y: t.clientY };
        touchPanActive = isZoomedIn(transformRef.current.scale);
        tapCandidate = {
          startX: t.clientX,
          startY: t.clientY,
          startAt: Date.now(),
          moved: false,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pinchActive && e.touches.length === 2) {
        e.preventDefault();
        const { dist, mid } = getTouchDistAndMid(e.touches[0]!, e.touches[1]!);
        const safeDist = Math.max(1, dist);
        const scaleRatio = safeDist / prevPinchDist;
        const panDelta = { x: mid.x - prevPinchMid.x, y: mid.y - prevPinchMid.y };

        const { viewport, baseFit } = getGeometry();
        const prevFocal = toOffsetFromCenter(prevPinchMid.x, prevPinchMid.y);
        const next = zoomAtPoint(
          transformRef.current,
          transformRef.current.scale * scaleRatio,
          prevFocal,
          viewport,
          baseFit,
          panDelta,
        );
        setTransformImmediate(next, false);

        prevPinchDist = safeDist;
        prevPinchMid = mid;
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0]!;
        if (tapCandidate) {
          const movedDist = Math.hypot(t.clientX - tapCandidate.startX, t.clientY - tapCandidate.startY);
          if (movedDist > TAP_MAX_MOVE_PX) {
            tapCandidate.moved = true;
          }
        }

        if (touchPanActive && isZoomedIn(transformRef.current.scale)) {
          e.preventDefault();
          const dx = t.clientX - lastTouchPos.x;
          const dy = t.clientY - lastTouchPos.y;
          lastTouchPos = { x: t.clientX, y: t.clientY };

          const cur = transformRef.current;
          const { viewport, baseFit } = getGeometry();
          const clamped = clampPan(cur.tx + dx, cur.ty + dy, cur.scale, viewport, baseFit);
          setTransformImmediate({ scale: cur.scale, tx: clamped.x, ty: clamped.y }, false);
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchActive && e.touches.length === 1) {
        // Smooth handoff from 2-finger pinch to 1-finger pan
        pinchActive = false;
        const remaining = e.touches[0]!;
        lastTouchPos = { x: remaining.clientX, y: remaining.clientY };
        touchPanActive = isZoomedIn(transformRef.current.scale);
        tapCandidate = null;
        return;
      }

      if (e.touches.length === 0) {
        if (tapCandidate && !tapCandidate.moved && !pinchActive) {
          const now = Date.now();
          const tapX = tapCandidate.startX;
          const tapY = tapCandidate.startY;
          if (
            lastTap &&
            now - lastTap.at <= DOUBLE_TAP_MAX_DELAY_MS &&
            Math.hypot(tapX - lastTap.x, tapY - lastTap.y) <= DOUBLE_TAP_MAX_DIST_PX
          ) {
            lastTap = null;
            lastTouchDoubleTapAtRef.current = now;
            const { viewport, baseFit } = getGeometry();
            const focal = toOffsetFromCenter(tapX, tapY);
            const target = computeDoubleTapTarget(transformRef.current, focal, viewport, baseFit);
            setTransformImmediate(target, true);
          } else {
            lastTap = { x: tapX, y: tapY, at: now };
          }
        }
        pinchActive = false;
        touchPanActive = false;
        tapCandidate = null;
      }
    };

    const onTouchCancel = () => {
      pinchActive = false;
      touchPanActive = false;
      tapCandidate = null;
    };

    vp.addEventListener('wheel', onWheel, { passive: false });
    vp.addEventListener('touchstart', onTouchStart, { passive: false });
    vp.addEventListener('touchmove', onTouchMove, { passive: false });
    vp.addEventListener('touchend', onTouchEnd, { passive: true });
    vp.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      vp.removeEventListener('wheel', onWheel);
      vp.removeEventListener('touchstart', onTouchStart);
      vp.removeEventListener('touchmove', onTouchMove);
      vp.removeEventListener('touchend', onTouchEnd);
      vp.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [imgSrc, getGeometry, toOffsetFromCenter, setTransformImmediate]);

  // Mouse drag-to-pan when zoomed in
  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement | null)?.closest('.ms-image-previewer__controls')) return;
      if (!isZoomedIn(transformRef.current.scale)) return;

      e.preventDefault();
      let lastX = e.clientX;
      let lastY = e.clientY;
      setIsDragging(true);

      const handleMouseMove = (ev: MouseEvent) => {
        const dx = ev.clientX - lastX;
        const dy = ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;

        const cur = transformRef.current;
        const { viewport, baseFit } = getGeometry();
        const clamped = clampPan(cur.tx + dx, cur.ty + dy, cur.scale, viewport, baseFit);
        setTransformImmediate({ scale: cur.scale, tx: clamped.x, ty: clamped.y }, false);
      };

      const handleMouseUp = () => {
        setIsDragging(false);
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [getGeometry, setTransformImmediate],
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement | null)?.closest('.ms-image-previewer__controls')) return;
      // Avoid double-triggering right after a touch double-tap
      if (Date.now() - lastTouchDoubleTapAtRef.current < 450) return;
      const { viewport, baseFit } = getGeometry();
      const focal = toOffsetFromCenter(e.clientX, e.clientY);
      const target = computeDoubleTapTarget(transformRef.current, focal, viewport, baseFit);
      setTransformImmediate(target, true);
    },
    [getGeometry, toOffsetFromCenter, setTransformImmediate],
  );

  const handleStepZoom = useCallback(
    (direction: 'in' | 'out') => {
      const { viewport, baseFit } = getGeometry();
      const factor = direction === 'in' ? ZOOM_STEP_FACTOR : 1 / ZOOM_STEP_FACTOR;
      const next = zoomAtPoint(
        transformRef.current,
        transformRef.current.scale * factor,
        { x: 0, y: 0 },
        viewport,
        baseFit,
      );
      setTransformImmediate(next, true);
    },
    [getGeometry, setTransformImmediate],
  );

  const handleResetFit = useCallback(() => {
    setTransformImmediate(INITIAL_IMAGE_TRANSFORM, true);
  }, [setTransformImmediate]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleStepZoom('in');
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleStepZoom('out');
      } else if (e.key === '0' || e.key === 'Escape') {
        e.preventDefault();
        handleResetFit();
      }
    },
    [handleStepZoom, handleResetFit],
  );

  if (error) {
    return (
      <div className="ms-image-previewer__error">
        <Icon name="error" size={48} />
        <p>Failed to load image: {error}</p>
      </div>
    );
  }

  if (!imgSrc) {
    return (
      <div className="ms-image-previewer__loading">
        <span>Loading Image...</span>
      </div>
    );
  }

  const zoomed = isZoomedIn(transform.scale);
  const zoomPercent = Math.round(transform.scale * 100);
  const cursorClass = isDragging
    ? 'ms-image-previewer--grabbing'
    : zoomed
      ? 'ms-image-previewer--grab'
      : 'ms-image-previewer--zoom-in';

  return (
    <div
      ref={viewportRef}
      className={`ms-image-previewer ${cursorClass}`}
      tabIndex={0}
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      aria-label={`Image preview: ${filePath.split('/').pop() ?? ''}`}
    >
      <img
        ref={imgRef}
        src={imgSrc}
        alt={filePath.split('/').pop()}
        draggable={false}
        className={`ms-image-previewer__img${animated ? ' ms-image-previewer__img--animated' : ''}`}
        onLoad={(e) => {
          naturalSizeRef.current = {
            width: e.currentTarget.naturalWidth,
            height: e.currentTarget.naturalHeight,
          };
        }}
        style={{
          transform: `translate3d(${transform.tx}px, ${transform.ty}px, 0) scale(${transform.scale})`,
        }}
      />

      <div className="ms-image-previewer__controls" role="toolbar" aria-label="Image zoom controls">
        <button
          type="button"
          className="ms-image-previewer__btn"
          onClick={() => handleStepZoom('out')}
          disabled={transform.scale <= MIN_IMAGE_SCALE + 0.001}
          title="Zoom Out (-)"
          aria-label="Zoom Out"
        >
          <Icon name="remove" size={14} />
        </button>
        <button
          type="button"
          className="ms-image-previewer__btn ms-image-previewer__btn--percent"
          onClick={handleResetFit}
          title={zoomed ? 'Reset to Fit (0)' : 'Fit to View'}
          aria-label="Fit to View"
        >
          {zoomed ? `${zoomPercent}%` : 'Fit'}
        </button>
        <button
          type="button"
          className="ms-image-previewer__btn"
          onClick={() => handleStepZoom('in')}
          disabled={transform.scale >= MAX_IMAGE_SCALE - 0.001}
          title="Zoom In (+)"
          aria-label="Zoom In"
        >
          <Icon name="add" size={14} />
        </button>
      </div>
    </div>
  );
};