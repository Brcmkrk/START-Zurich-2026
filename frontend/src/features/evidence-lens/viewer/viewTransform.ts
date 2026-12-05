/**
 * Pure view math of the evidence image viewer. No DOM, no React.
 *
 * Coordinate systems:
 * - image space: pixels of the image as displayed by the browser (EXIF orientation applied), origin top-left;
 * - viewport space: CSS pixels inside the viewer's viewport element (its padding box), origin top-left.
 *
 * The view is `{ zoom, cx, cy, rotation }`: (cx, cy) is the image point shown at the viewport centre and zoom 1 means
 * the whole (rotated) image fits the viewport ("contain", letterboxed). One affine matrix maps image space to viewport
 * space; the image and every overlay are drawn in image space under that single matrix, so they cannot drift apart.
 */

import type { BoundingBox } from '../model';

export type Rotation = 0 | 90 | 180 | 270;
export const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

export interface ViewState {
  zoom: number;
  /** Image point (image pixels) at the viewport centre. */
  cx: number;
  cy: number;
  /** Clockwise, view only. */
  rotation: Rotation;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Image size and viewport size, both in pixels. */
export interface ViewFrame {
  imageW: number;
  imageH: number;
  viewportW: number;
  viewportH: number;
}

/** CSS `matrix(a, b, c, d, e, f)`: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export interface ViewLayout {
  /** Scale at zoom 1 (the whole rotated image fits the viewport). */
  fitScale: number;
  /** fitScale × zoom. */
  scale: number;
  /** Image space -> viewport space. */
  matrix: Matrix;
  /** Viewport space -> image space. */
  inverse: Matrix;
  /** CSS transform for an element sized to the image's pixel size with `transform-origin: 0 0`. */
  transform: string;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;
/** A focus never zooms in further than this. */
export const MAX_FOCUS_ZOOM = 4;
/** A focused box takes at most this share of the viewport's smaller side. */
export const FOCUS_SHARE = 0.45;
/** When zoomed in, at least this share of the viewport (per axis) stays covered by the image. */
export const MIN_COVER = 0.2;
/**
 * The pan range grows from nothing at zoom 1 (image centred) to the full range at zoom 1 + PAN_RAMP, so zooming out
 * glides back to the centred view instead of jumping.
 */
export const PAN_RAMP = 0.5;

/** Exact cos/sin for the four view rotations (no floating error from Math.cos). */
const TRIG: Record<Rotation, readonly [cos: number, sin: number]> = {
  0: [1, 0],
  90: [0, 1],
  180: [-1, 0],
  270: [0, -1],
};

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function isRotation(value: unknown): value is Rotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

export function nextRotation(rotation: Rotation): Rotation {
  return ((rotation + 90) % 360) as Rotation;
}

export function clampZoom(zoom: number): number {
  return Number.isFinite(zoom) ? clamp(zoom, MIN_ZOOM, MAX_ZOOM) : MIN_ZOOM;
}

/** Size of the image as it appears after the view rotation. */
export function rotatedSize(imageW: number, imageH: number, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270 ? { width: imageH, height: imageW } : { width: imageW, height: imageH };
}

/** Scale at which the whole rotated image fits the viewport. 1 when a size is unknown (nothing sensible to fit). */
export function fitScale(frame: ViewFrame, rotation: Rotation): number {
  const { imageW, imageH, viewportW, viewportH } = frame;
  if (![imageW, imageH, viewportW, viewportH].every(positive)) return 1;
  const r = rotatedSize(imageW, imageH, rotation);
  return Math.min(viewportW / r.width, viewportH / r.height);
}

/** The whole image, centred, at zoom 1. */
export function fit(imageW: number, imageH: number, rotation: Rotation = 0): ViewState {
  return { zoom: MIN_ZOOM, cx: imageW / 2, cy: imageH / 2, rotation };
}

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

export function invertMatrix(m: Matrix): Matrix {
  const det = m.a * m.d - m.b * m.c;
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

/**
 * Places the image in the viewport: scale fitScale × zoom, rotation about the image point (cx, cy), which lands on
 * the viewport centre. Viewport = centre + R·s·(p − c).
 */
export function layout(state: ViewState, frame: ViewFrame): ViewLayout {
  const base = fitScale(frame, state.rotation);
  const scale = base * state.zoom;
  const [cos, sin] = TRIG[state.rotation];
  const a = scale * cos;
  const b = scale * sin;
  const c = -scale * sin;
  const d = scale * cos;
  const e = frame.viewportW / 2 - (a * state.cx + c * state.cy);
  const f = frame.viewportH / 2 - (b * state.cx + d * state.cy);
  const matrix: Matrix = { a, b, c, d, e, f };
  return {
    fitScale: base,
    scale,
    matrix,
    inverse: invertMatrix(matrix),
    transform: `matrix(${a}, ${b}, ${c}, ${d}, ${e}, ${f})`,
  };
}

export function clientToImage(point: Point, view: ViewLayout): Point {
  return applyMatrix(view.inverse, point);
}

export function imageToClient(point: Point, view: ViewLayout): Point {
  return applyMatrix(view.matrix, point);
}

/**
 * Keeps zoom in [MIN_ZOOM, MAX_ZOOM] and the image in view: at zoom 1 the image is centred; zoomed in, at least
 * MIN_COVER of the viewport stays covered along each axis (or the whole image is visible on an axis where it is
 * smaller than that).
 */
export function clampView(state: ViewState, frame: ViewFrame): ViewState {
  const zoom = clampZoom(state.zoom);
  const { imageW, imageH, viewportW, viewportH } = frame;
  if (![imageW, imageH, viewportW, viewportH].every(positive)) return { ...state, zoom };
  const s = fitScale(frame, state.rotation) * zoom;
  const [cos, sin] = TRIG[state.rotation];
  // Displacement of the image centre from the viewport centre, in viewport pixels: o = R·s·(imageCentre − c).
  const ux = imageW / 2 - state.cx;
  const uy = imageH / 2 - state.cy;
  const ox = s * (cos * ux - sin * uy);
  const oy = s * (sin * ux + cos * uy);
  const shown = rotatedSize(imageW * s, imageH * s, state.rotation);
  const ramp = clamp((zoom - MIN_ZOOM) / PAN_RAMP, 0, 1);
  const range = (displayed: number, viewport: number) =>
    ramp * Math.max(0, displayed / 2 + viewport / 2 - Math.min(displayed, MIN_COVER * viewport));
  const maxX = range(shown.width, viewportW);
  const maxY = range(shown.height, viewportH);
  const cox = clamp(ox, -maxX, maxX);
  const coy = clamp(oy, -maxY, maxY);
  if (cox === ox && coy === oy && Number.isFinite(state.cx) && Number.isFinite(state.cy)) {
    return { ...state, zoom };
  }
  // Back to image space: imageCentre − c = Rᵀ·o / s.
  return {
    zoom,
    cx: imageW / 2 - (cos * cox + sin * coy) / s,
    cy: imageH / 2 - (-sin * cox + cos * coy) / s,
    rotation: state.rotation,
  };
}

/** Multiplies the zoom by `factor`, keeping the image point under `anchor` (viewport pixels) where it is. */
export function zoomAt(state: ViewState, factor: number, anchor: Point, frame: ViewFrame): ViewState {
  const current = clampView(state, frame);
  const zoom = clampZoom(current.zoom * factor);
  if (zoom === current.zoom) return current;
  const p = clientToImage(anchor, layout(current, frame));
  const s = fitScale(frame, current.rotation) * zoom;
  const [cos, sin] = TRIG[current.rotation];
  const vx = anchor.x - frame.viewportW / 2;
  const vy = anchor.y - frame.viewportH / 2;
  // anchor = centre + R·s·(p − c)  =>  c = p − Rᵀ·(anchor − centre) / s
  return clampView(
    { zoom, cx: p.x - (cos * vx + sin * vy) / s, cy: p.y - (-sin * vx + cos * vy) / s, rotation: current.rotation },
    frame,
  );
}

/** Zoom about the viewport centre (toolbar buttons and keys). */
export function zoomBy(state: ViewState, factor: number, frame: ViewFrame): ViewState {
  return zoomAt(state, factor, { x: frame.viewportW / 2, y: frame.viewportH / 2 }, frame);
}

/** Moves the image by (dx, dy) viewport pixels, as when dragging it. */
export function panBy(state: ViewState, dx: number, dy: number, frame: ViewFrame): ViewState {
  const current = clampView(state, frame);
  const s = fitScale(frame, current.rotation) * current.zoom;
  const [cos, sin] = TRIG[current.rotation];
  return clampView(
    { ...current, cx: current.cx - (cos * dx + sin * dy) / s, cy: current.cy - (-sin * dx + cos * dy) / s },
    frame,
  );
}

/** Rotates the view 90° clockwise about the image point at the viewport centre. */
export function rotateView(state: ViewState, frame: ViewFrame): ViewState {
  return clampView({ ...state, rotation: nextRotation(state.rotation) }, frame);
}

/** A normalized box (0..1) in image pixels. */
export function boxToPixels(box: BoundingBox, imageW: number, imageH: number): BoundingBox {
  return { x: box.x * imageW, y: box.y * imageH, width: box.width * imageW, height: box.height * imageH };
}

/**
 * The view that shows a normalized box with context: centred on the box (as far as the pan clamp allows), the box
 * taking at most FOCUS_SHARE of the viewport's smaller side, zoom within [MIN_ZOOM, MAX_FOCUS_ZOOM]. An unusable box
 * gives the fitted view.
 */
export function focusOn(
  box: BoundingBox,
  frame: ViewFrame,
  rotation: Rotation,
): ViewState {
  const { imageW, imageH, viewportW, viewportH } = frame;
  const usable =
    [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
    box.width >= 0 &&
    box.height >= 0 &&
    [imageW, imageH, viewportW, viewportH].every(positive);
  if (!usable) return fit(imageW, imageH, rotation);
  const px = boxToPixels(box, imageW, imageH);
  const shown = rotatedSize(px.width, px.height, rotation);
  const largestAtFit = Math.max(shown.width, shown.height) * fitScale(frame, rotation);
  const limit = FOCUS_SHARE * Math.min(viewportW, viewportH);
  const wanted = largestAtFit > 0 ? limit / largestAtFit : MAX_FOCUS_ZOOM;
  const zoom = clamp(wanted, MIN_ZOOM, MAX_FOCUS_ZOOM);
  return clampView({ zoom, cx: px.x + px.width / 2, cy: px.y + px.height / 2, rotation }, frame);
}
