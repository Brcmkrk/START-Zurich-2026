import type { BoundingBox, NormalizedPoint } from '../model';

/**
 * Transformations between two frames of the same page (e.g. an OCR result on a cropped or deskewed revision mapped
 * back to the displayed image). Only applied when a source supplies the matrix; never estimated here.
 */

/** SVG matrix order: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Affine = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/** 3x3 projective matrix, 9 values, row-major. */
export type Homography = readonly number[];

export type FrameTransform = { kind: 'affine'; m: Affine } | { kind: 'homography'; h: Homography };

const W_EPSILON = 1e-12;

export function applyAffine(p: NormalizedPoint, m: Affine): NormalizedPoint {
  const [x, y] = p;
  const [a, b, c, d, e, f] = m;
  return [a * x + c * y + e, b * x + d * y + f];
}

/** Projective mapping of a point; null when the matrix is not 3x3 or the point maps to infinity (w ~ 0). */
export function applyHomography(p: NormalizedPoint, h: Homography): NormalizedPoint | null {
  if (h.length !== 9) return null;
  const [x, y] = p;
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = h as [number, number, number, number, number, number, number, number, number];
  const w = h6 * x + h7 * y + h8;
  if (!Number.isFinite(w) || Math.abs(w) < W_EPSILON) return null;
  const out: NormalizedPoint = [(h0 * x + h1 * y + h2) / w, (h3 * x + h4 * y + h5) / w];
  return Number.isFinite(out[0]) && Number.isFinite(out[1]) ? out : null;
}

/**
 * Transforms the four corners of a box (top-left, top-right, bottom-right, bottom-left). `polygon` is the
 * transformed corners in that order, `box` their axis-aligned bounds. null if any corner cannot be transformed (or,
 * for a homography, the corners do not all lie on the same side of the horizon).
 */
export function transformBox(
  box: BoundingBox,
  t: FrameTransform,
): { box: BoundingBox; polygon: NormalizedPoint[] } | null {
  const corners: NormalizedPoint[] = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height],
    [box.x, box.y + box.height],
  ];
  if (t.kind === 'homography') {
    // A box whose corners lie on both sides of the horizon (w changes sign) does not map to a bounded quadrilateral.
    if (t.h.length !== 9) return null;
    const signs = corners.map(([x, y]) => Math.sign(t.h[6]! * x + t.h[7]! * y + t.h[8]!));
    if (signs.some((s) => s !== signs[0])) return null;
  }
  const polygon: NormalizedPoint[] = [];
  for (const corner of corners) {
    const p = t.kind === 'affine' ? applyAffine(corner, t.m) : applyHomography(corner, t.h);
    if (p === null || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    polygon.push(p);
  }
  const xs = polygon.map((p) => p[0]);
  const ys = polygon.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { box: { x: x0, y: y0, width: Math.max(...xs) - x0, height: Math.max(...ys) - y0 }, polygon };
}
