import type { BoundingBox, NormalizedPoint } from '../model';

/**
 * Box arithmetic for the evidence lens. Pure functions; nothing here guesses a location. Invalid input is rejected
 * (thrown as EvidenceGeometryError, or reported as a failed BoxCheck), never repaired beyond clamping a tiny
 * overshoot at the image edge.
 */

export type EvidenceGeometryReason = 'not_finite' | 'not_positive' | 'out_of_bounds' | 'bad_image_size' | 'empty';

export class EvidenceGeometryError extends Error {
  readonly reason: EvidenceGeometryReason;

  constructor(reason: EvidenceGeometryReason, message?: string) {
    super(message ?? `Evidence geometry: ${reason}`);
    this.name = 'EvidenceGeometryError';
    this.reason = reason;
  }
}

export type BoxCheck =
  | { ok: true; box: BoundingBox }
  | { ok: false; reason: 'not_finite' | 'not_positive' | 'out_of_bounds' };

/** Default overshoot allowed at the image edge, as a fraction of the image dimension. */
export const EDGE_TOLERANCE = 0.02;

function allFinite(...values: number[]): boolean {
  return values.every((v) => typeof v === 'number' && Number.isFinite(v));
}

/** Clamps one axis [start, start + size] into [0, 1]; null when nothing positive is left. */
function clampAxis(start: number, size: number): readonly [number, number] | null {
  let s = start;
  let len = size;
  if (s < 0) {
    len += s;
    s = 0;
  }
  if (s + len > 1) len = 1 - s;
  return len > 0 ? [s, len] : null;
}

/**
 * Checks an already normalized box (fractions of the image). Width and height must be positive (so the all-zero
 * "no box" value fails with not_positive). An overshoot of at most `tolerance` beyond an edge is clamped into
 * [0, 1]; more is rejected.
 */
export function checkNormalizedBox(box: BoundingBox, tolerance: number = EDGE_TOLERANCE): BoxCheck {
  const { x, y, width, height } = box;
  if (!allFinite(x, y, width, height)) return { ok: false, reason: 'not_finite' };
  if (!(width > 0) || !(height > 0)) return { ok: false, reason: 'not_positive' };
  const tol = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : 0;
  if (x < -tol || y < -tol || x + width > 1 + tol || y + height > 1 + tol) {
    return { ok: false, reason: 'out_of_bounds' };
  }
  if (x >= 0 && y >= 0 && x + width <= 1 && y + height <= 1) return { ok: true, box: { x, y, width, height } };
  const cx = clampAxis(x, width);
  const cy = clampAxis(y, height);
  if (!cx || !cy) return { ok: false, reason: 'out_of_bounds' };
  return { ok: true, box: { x: cx[0], y: cy[0], width: cx[1], height: cy[1] } };
}

function checkImageSize(imageWidth: number, imageHeight: number): void {
  if (!allFinite(imageWidth, imageHeight) || !(imageWidth > 0) || !(imageHeight > 0)) {
    throw new EvidenceGeometryError('bad_image_size');
  }
}

/**
 * Pixel box -> normalized box. Validates finite numbers, a positive image size, a positive box size and that the box
 * lies within the image (an overshoot of up to 2% of the image dimension is clamped; more is rejected).
 */
export function normalizeBoundingBox(box: BoundingBox, imageWidth: number, imageHeight: number): BoundingBox {
  checkImageSize(imageWidth, imageHeight);
  if (!allFinite(box.x, box.y, box.width, box.height)) throw new EvidenceGeometryError('not_finite');
  if (!(box.width > 0) || !(box.height > 0)) throw new EvidenceGeometryError('not_positive');
  const check = checkNormalizedBox(
    { x: box.x / imageWidth, y: box.y / imageHeight, width: box.width / imageWidth, height: box.height / imageHeight },
    EDGE_TOLERANCE,
  );
  if (!check.ok) throw new EvidenceGeometryError(check.reason);
  return check.box;
}

/** Normalized box -> pixel box of an image of the given size. */
export function toPixelBox(box: BoundingBox, imageWidth: number, imageHeight: number): BoundingBox {
  checkImageSize(imageWidth, imageHeight);
  if (!allFinite(box.x, box.y, box.width, box.height)) throw new EvidenceGeometryError('not_finite');
  return { x: box.x * imageWidth, y: box.y * imageHeight, width: box.width * imageWidth, height: box.height * imageHeight };
}

/** The smallest box containing all boxes (min/max of the edges). Throws `empty` for no boxes. */
export function unionBoxes(boxes: readonly BoundingBox[]): BoundingBox {
  if (boxes.length === 0) throw new EvidenceGeometryError('empty');
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    if (!allFinite(b.x, b.y, b.width, b.height)) throw new EvidenceGeometryError('not_finite');
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.width);
    y1 = Math.max(y1, b.y + b.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Area shared by two boxes (0 when they only touch or are apart). */
export function intersectionArea(a: BoundingBox, b: BoundingBox): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** true when the boxes share a positive area (touching edges do not count). */
export function boxesIntersect(a: BoundingBox, b: BoundingBox): boolean {
  return intersectionArea(a, b) > 0;
}

export function boxCenter(b: BoundingBox): NormalizedPoint {
  return [b.x + b.width / 2, b.y + b.height / 2];
}

/** Axis-aligned bounds of a polygon. Throws `empty` for no points and `not_finite` for a non-finite point. */
export function polygonBounds(points: readonly (readonly [number, number])[]): BoundingBox {
  if (points.length === 0) throw new EvidenceGeometryError('empty');
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    if (!allFinite(x, y)) throw new EvidenceGeometryError('not_finite');
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
