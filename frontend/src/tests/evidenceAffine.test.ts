import { describe, expect, it } from 'vitest';
import { applyAffine, applyHomography, transformBox, type Affine, type Homography } from '../features/evidence-lens/lib/affine';

const IDENTITY_AFFINE: Affine = [1, 0, 0, 1, 0, 0];
const IDENTITY_H: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

describe('applyAffine', () => {
  it('uses the SVG matrix order (x\' = a x + c y + e, y\' = b x + d y + f)', () => {
    expect(applyAffine([0.3, 0.4], IDENTITY_AFFINE)).toEqual([0.3, 0.4]);
    const [sx, sy] = applyAffine([0.3, 0.4], [2, 0, 0, 3, 0.1, 0.2]);
    expect(sx).toBeCloseTo(0.7, 12);
    expect(sy).toBeCloseTo(1.4, 12);
    // a=1 b=2 c=3 d=4 e=5 f=6: x' = 1*1 + 3*1 + 5 = 9, y' = 2*1 + 4*1 + 6 = 12
    expect(applyAffine([1, 1], [1, 2, 3, 4, 5, 6])).toEqual([9, 12]);
  });
});

describe('applyHomography', () => {
  it('maps points projectively (row-major 3 x 3)', () => {
    expect(applyHomography([0.3, 0.4], IDENTITY_H)).toEqual([0.3, 0.4]);
    // Uniform scale of the matrix does not change the mapping.
    expect(applyHomography([0.3, 0.4], IDENTITY_H.map((v) => v * 5))).toEqual([0.3, 0.4]);
    const h: Homography = [1, 0, 0, 0, 1, 0, 1, 0, 1]; // w = x + 1
    const p = applyHomography([1, 1], h)!;
    expect(p[0]).toBeCloseTo(0.5, 12);
    expect(p[1]).toBeCloseTo(0.5, 12);
  });

  it('returns null when w is ~0 or the matrix is not 3 x 3', () => {
    expect(applyHomography([1, 0], [1, 0, 0, 0, 1, 0, -1, 0, 1])).toBeNull();
    expect(applyHomography([0.5, 0.5], [1, 0, 0, 0, 1, 0, 0, 0])).toBeNull();
    expect(applyHomography([0.5, 0.5], [1, 0, 0, 0, 1, 0, 0, 0, Number.NaN])).toBeNull();
  });
});

describe('transformBox', () => {
  const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.1 };

  it('transforms the four corners; the box is their bounds', () => {
    const r = transformBox(box, { kind: 'affine', m: [1, 0, 0, 1, 0.05, -0.1] })!;
    expect(r.polygon).toHaveLength(4);
    expect(r.box.x).toBeCloseTo(0.15, 12);
    expect(r.box.y).toBeCloseTo(0.1, 12);
    expect(r.box.width).toBeCloseTo(0.3, 12);
    expect(r.box.height).toBeCloseTo(0.1, 12);
  });

  it('keeps the rotated outline in the polygon and bounds it in the box', () => {
    // Rotation by 90 degrees about the origin, then shifted back into the unit square: (x, y) -> (1 - y, x).
    const r = transformBox(box, { kind: 'affine', m: [0, 1, -1, 0, 1, 0] })!;
    const expected: [number, number][] = [
      [0.8, 0.1],
      [0.8, 0.4],
      [0.7, 0.4],
      [0.7, 0.1],
    ];
    r.polygon.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(expected[i]![0], 12);
      expect(y).toBeCloseTo(expected[i]![1], 12);
    });
    expect(r.box.x).toBeCloseTo(0.7, 12);
    expect(r.box.y).toBeCloseTo(0.1, 12);
    expect(r.box.width).toBeCloseTo(0.1, 12);
    expect(r.box.height).toBeCloseTo(0.3, 12);
  });

  it('applies a homography to every corner', () => {
    const r = transformBox(box, { kind: 'homography', h: IDENTITY_H })!;
    expect(r.box.x).toBeCloseTo(0.1, 12);
    expect(r.box.width).toBeCloseTo(0.3, 12);
    const perspective = transformBox(box, { kind: 'homography', h: [1, 0, 0, 0, 1, 0, 0.5, 0, 1] })!;
    expect(perspective.polygon[1]![0]).toBeCloseTo(0.4 / 1.2, 12);
  });

  it('returns null when any corner fails', () => {
    expect(transformBox(box, { kind: 'homography', h: [1, 0, 0, 0, 1, 0, -10, 0, 1] })).toBeNull();
    expect(transformBox(box, { kind: 'homography', h: [1, 0, 0] })).toBeNull();
    expect(transformBox(box, { kind: 'affine', m: [Number.NaN, 0, 0, 1, 0, 0] })).toBeNull();
  });
});
