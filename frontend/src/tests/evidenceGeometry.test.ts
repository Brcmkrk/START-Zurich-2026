import { describe, expect, it } from 'vitest';
import {
  EvidenceGeometryError,
  boxCenter,
  boxesIntersect,
  checkNormalizedBox,
  intersectionArea,
  normalizeBoundingBox,
  polygonBounds,
  toPixelBox,
  unionBoxes,
} from '../features/evidence-lens/lib/geometry';

function reasonOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(EvidenceGeometryError);
    return (err as EvidenceGeometryError).reason;
  }
}

describe('normalizeBoundingBox', () => {
  it('turns a pixel box into fractions of the image', () => {
    expect(normalizeBoundingBox({ x: 100, y: 50, width: 200, height: 100 }, 1000, 500)).toEqual({
      x: 0.1,
      y: 0.1,
      width: 0.2,
      height: 0.2,
    });
  });

  it('rejects a bad image size', () => {
    const box = { x: 0, y: 0, width: 10, height: 10 };
    expect(reasonOf(() => normalizeBoundingBox(box, 0, 100))).toBe('bad_image_size');
    expect(reasonOf(() => normalizeBoundingBox(box, 100, -1))).toBe('bad_image_size');
    expect(reasonOf(() => normalizeBoundingBox(box, Number.NaN, 100))).toBe('bad_image_size');
    expect(reasonOf(() => normalizeBoundingBox(box, Infinity, 100))).toBe('bad_image_size');
  });

  it('rejects non-finite values and zero or negative sizes', () => {
    expect(reasonOf(() => normalizeBoundingBox({ x: Number.NaN, y: 0, width: 1, height: 1 }, 10, 10))).toBe('not_finite');
    expect(reasonOf(() => normalizeBoundingBox({ x: 0, y: 0, width: Infinity, height: 1 }, 10, 10))).toBe('not_finite');
    expect(reasonOf(() => normalizeBoundingBox({ x: 0, y: 0, width: 0, height: 1 }, 10, 10))).toBe('not_positive');
    expect(reasonOf(() => normalizeBoundingBox({ x: 0, y: 0, width: 1, height: -2 }, 10, 10))).toBe('not_positive');
  });

  it('clamps an overshoot of up to 2% and rejects more', () => {
    // 1000 px wide: 15 px left of the edge is 1.5%.
    const clamped = normalizeBoundingBox({ x: -15, y: 0, width: 115, height: 100 }, 1000, 1000);
    expect(clamped.x).toBe(0);
    expect(clamped.width).toBeCloseTo(0.1, 12);
    const right = normalizeBoundingBox({ x: 900, y: 900, width: 115, height: 110 }, 1000, 1000);
    expect(right.x + right.width).toBeCloseTo(1, 12);
    expect(right.y + right.height).toBeCloseTo(1, 12);
    expect(reasonOf(() => normalizeBoundingBox({ x: -25, y: 0, width: 100, height: 100 }, 1000, 1000))).toBe('out_of_bounds');
    expect(reasonOf(() => normalizeBoundingBox({ x: 950, y: 0, width: 80, height: 100 }, 1000, 1000))).toBe('out_of_bounds');
  });
});

describe('checkNormalizedBox', () => {
  it('accepts a box inside the image unchanged', () => {
    expect(checkNormalizedBox({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 })).toEqual({
      ok: true,
      box: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });
  });

  it('rejects the all-zero "no box" value as not positive', () => {
    expect(checkNormalizedBox({ x: 0, y: 0, width: 0, height: 0 })).toEqual({ ok: false, reason: 'not_positive' });
  });

  it('rejects non-finite values', () => {
    expect(checkNormalizedBox({ x: 0, y: Number.NaN, width: 0.1, height: 0.1 })).toEqual({ ok: false, reason: 'not_finite' });
  });

  it('clamps a tiny overshoot and rejects a larger one', () => {
    const r = checkNormalizedBox({ x: -0.01, y: 0.5, width: 0.2, height: 0.505 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.box.x).toBe(0);
      expect(r.box.width).toBeCloseTo(0.19, 12);
      expect(r.box.y + r.box.height).toBeCloseTo(1, 12);
    }
    expect(checkNormalizedBox({ x: -0.03, y: 0, width: 0.2, height: 0.2 })).toEqual({ ok: false, reason: 'out_of_bounds' });
    expect(checkNormalizedBox({ x: 0.9, y: 0, width: 0.2, height: 0.2 })).toEqual({ ok: false, reason: 'out_of_bounds' });
    expect(checkNormalizedBox({ x: 0.9, y: 0, width: 0.2, height: 0.2 }, 0.1).ok).toBe(true);
  });

  it('rejects a box that lies only in the tolerance band', () => {
    expect(checkNormalizedBox({ x: -0.02, y: 0.1, width: 0.01, height: 0.1 })).toEqual({ ok: false, reason: 'out_of_bounds' });
  });
});

describe('box helpers', () => {
  const a = { x: 0, y: 0, width: 0.5, height: 0.5 };
  const b = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
  const touching = { x: 0.5, y: 0, width: 0.2, height: 0.2 };

  it('unions boxes with the min/max formula and rejects an empty list', () => {
    expect(unionBoxes([a, b])).toEqual({ x: 0, y: 0, width: 0.75, height: 0.75 });
    expect(unionBoxes([b])).toEqual(b);
    expect(reasonOf(() => unionBoxes([]))).toBe('empty');
  });

  it('computes intersections; touching edges do not intersect', () => {
    expect(intersectionArea(a, b)).toBeCloseTo(0.0625, 12);
    expect(boxesIntersect(a, b)).toBe(true);
    expect(intersectionArea(a, touching)).toBe(0);
    expect(boxesIntersect(a, touching)).toBe(false);
    expect(boxesIntersect(a, { x: 0.8, y: 0.8, width: 0.1, height: 0.1 })).toBe(false);
  });

  it('converts to pixels, finds the centre and bounds a polygon', () => {
    expect(toPixelBox({ x: 0.1, y: 0.2, width: 0.5, height: 0.25 }, 1000, 400)).toEqual({ x: 100, y: 80, width: 500, height: 100 });
    expect(reasonOf(() => toPixelBox(a, 0, 10))).toBe('bad_image_size');
    const [cx, cy] = boxCenter({ x: 0.2, y: 0.4, width: 0.2, height: 0.2 });
    expect(cx).toBeCloseTo(0.3, 12);
    expect(cy).toBeCloseTo(0.5, 12);
    const bounds = polygonBounds([[0.2, 0.1], [0.6, 0.3], [0.4, 0.5]]);
    expect(bounds.x).toBe(0.2);
    expect(bounds.y).toBe(0.1);
    expect(bounds.width).toBeCloseTo(0.4, 12);
    expect(bounds.height).toBeCloseTo(0.4, 12);
    expect(reasonOf(() => polygonBounds([]))).toBe('empty');
    expect(reasonOf(() => polygonBounds([[0, Number.NaN]]))).toBe('not_finite');
  });
});
