/**
 * Pure zoom & pan geometry helpers for ImagePreviewer.
 *
 * Coordinate space:
 * - Image is centered in the viewport and transformed with:
 *   `translate3d(tx px, ty px, 0) scale(scale)` with `transform-origin: center center`.
 * - Focal points are expressed relative to the viewport center:
 *   `focal = { x: clientX - viewportCenterX, y: clientY - viewportCenterY }`.
 */

export const MIN_IMAGE_SCALE = 1;
export const MAX_IMAGE_SCALE = 8;
export const DOUBLE_TAP_ZOOM_SCALE = 2.5;
export const FIT_SCALE_EPSILON = 0.02;

export interface ImageTransform {
  scale: number;
  tx: number;
  ty: number;
}

export interface Size2D {
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export const INITIAL_IMAGE_TRANSFORM: ImageTransform = {
  scale: MIN_IMAGE_SCALE,
  tx: 0,
  ty: 0,
};

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return MIN_IMAGE_SCALE;
  return Math.max(MIN_IMAGE_SCALE, Math.min(MAX_IMAGE_SCALE, scale));
}

export function isZoomedIn(scale: number): boolean {
  return scale > MIN_IMAGE_SCALE + FIT_SCALE_EPSILON;
}

export function computeBaseFitSize(
  viewport: Size2D,
  natural: Size2D,
  paddingRatio = 0.92,
): Size2D {
  const maxW = Math.max(1, viewport.width * paddingRatio);
  const maxH = Math.max(1, viewport.height * paddingRatio);
  if (natural.width <= 0 || natural.height <= 0) {
    return { width: maxW, height: maxH };
  }
  const fitRatio = Math.min(maxW / natural.width, maxH / natural.height, 1);
  return {
    width: natural.width * fitRatio,
    height: natural.height * fitRatio,
  };
}

export function clampPan(
  tx: number,
  ty: number,
  scale: number,
  viewport: Size2D,
  baseFit: Size2D,
): Point2D {
  if (!isZoomedIn(scale)) {
    return { x: 0, y: 0 };
  }
  const scaledW = baseFit.width * scale;
  const scaledH = baseFit.height * scale;
  const maxX = Math.max(0, (scaledW - viewport.width) / 2);
  const maxY = Math.max(0, (scaledH - viewport.height) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, Number.isFinite(tx) ? tx : 0)),
    y: Math.max(-maxY, Math.min(maxY, Number.isFinite(ty) ? ty : 0)),
  };
}

export function zoomAtPoint(
  current: ImageTransform,
  nextScaleRaw: number,
  focalOffsetFromCenter: Point2D,
  viewport: Size2D,
  baseFit: Size2D,
  panDelta?: Point2D,
): ImageTransform {
  const nextScale = clampScale(nextScaleRaw);
  if (!isZoomedIn(nextScale)) {
    return { scale: MIN_IMAGE_SCALE, tx: 0, ty: 0 };
  }
  const safeCurrentScale = Math.max(MIN_IMAGE_SCALE, current.scale);
  const ratio = nextScale / safeCurrentScale;
  const rawTx =
    focalOffsetFromCenter.x -
    (focalOffsetFromCenter.x - current.tx) * ratio +
    (panDelta?.x ?? 0);
  const rawTy =
    focalOffsetFromCenter.y -
    (focalOffsetFromCenter.y - current.ty) * ratio +
    (panDelta?.y ?? 0);
  const clamped = clampPan(rawTx, rawTy, nextScale, viewport, baseFit);
  return {
    scale: nextScale,
    tx: clamped.x,
    ty: clamped.y,
  };
}

export function computeDoubleTapTarget(
  current: ImageTransform,
  tapOffsetFromCenter: Point2D,
  viewport: Size2D,
  baseFit: Size2D,
  zoomScale = DOUBLE_TAP_ZOOM_SCALE,
): ImageTransform {
  if (isZoomedIn(current.scale)) {
    return { scale: MIN_IMAGE_SCALE, tx: 0, ty: 0 };
  }
  return zoomAtPoint(current, zoomScale, tapOffsetFromCenter, viewport, baseFit);
}
