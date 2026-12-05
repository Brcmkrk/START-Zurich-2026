/**
 * Pure helpers for manual localisation ("Locate manually"): the pharmacist draws one rectangle on the page image.
 * Boxes are normalized (0..1 of the displayed image) and always stay inside the image.
 */
import type { BoundingBox } from '../model';
import type { Point } from './viewTransform';

/** A box narrower or lower than this share of the image is refused. */
export const MIN_BOX_SHARE = 0.005;
/** Size of the box that Enter places, as shares of the image. */
export const DEFAULT_BOX_SIZE = { width: 0.2, height: 0.08 } as const;
/** Arrow-key step, and with Shift. */
export const BOX_STEP = 0.01;
export const BOX_BIG_STEP = 0.05;
/** Keyboard resizing never goes below this, so the box stays a box (it is then refused as too small). */
const MIN_KEYBOARD_SIZE = 0.001;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Six decimals: keyboard steps give 0.41, not 0.41000000000000003. */
function tidy(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function tidyBox(box: BoundingBox): BoundingBox {
  return { x: tidy(box.x), y: tidy(box.y), width: tidy(box.width), height: tidy(box.height) };
}

/** The default box, centred on (cx, cy) (normalized; the image centre by default) and kept inside the image. */
export function defaultBox(cx = 0.5, cy = 0.5): BoundingBox {
  const { width, height } = DEFAULT_BOX_SIZE;
  return tidyBox({
    x: clamp(cx - width / 2, 0, 1 - width),
    y: clamp(cy - height / 2, 0, 1 - height),
    width,
    height,
  });
}

/** A point in image pixels clamped to the image. */
export function clampToImage(p: Point, imageW: number, imageH: number): Point {
  return { x: clamp(p.x, 0, imageW), y: clamp(p.y, 0, imageH) };
}

/** The normalized box spanned by two image-pixel points (any two opposite corners), clamped to the image. */
export function boxFromPoints(a: Point, b: Point, imageW: number, imageH: number): BoundingBox {
  const p = clampToImage(a, imageW, imageH);
  const q = clampToImage(b, imageW, imageH);
  return {
    x: Math.min(p.x, q.x) / imageW,
    y: Math.min(p.y, q.y) / imageH,
    width: Math.abs(q.x - p.x) / imageW,
    height: Math.abs(q.y - p.y) / imageH,
  };
}

/** Moves the box, stopping at the image edges. */
export function moveBox(box: BoundingBox, dx: number, dy: number): BoundingBox {
  return tidyBox({
    ...box,
    x: clamp(box.x + dx, 0, 1 - box.width),
    y: clamp(box.y + dy, 0, 1 - box.height),
  });
}

/** Changes width and height (top-left corner fixed), staying inside the image. */
export function resizeBox(box: BoundingBox, dw: number, dh: number): BoundingBox {
  return tidyBox({
    ...box,
    width: clamp(box.width + dw, MIN_KEYBOARD_SIZE, 1 - box.x),
    height: clamp(box.height + dh, MIN_KEYBOARD_SIZE, 1 - box.y),
  });
}

export function isTooSmall(box: BoundingBox): boolean {
  return !(box.width >= MIN_BOX_SHARE && box.height >= MIN_BOX_SHARE);
}
