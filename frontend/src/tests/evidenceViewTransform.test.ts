import { describe, expect, it } from 'vitest';
import type { BoundingBox } from '../features/evidence-lens/model';
import {
  boxToPixels,
  clampView,
  clientToImage,
  fit,
  fitScale,
  focusOn,
  imageToClient,
  layout,
  MAX_FOCUS_ZOOM,
  MAX_ZOOM,
  MIN_COVER,
  panBy,
  rotatedSize,
  rotateView,
  ROTATIONS,
  zoomAt,
  zoomBy,
  type Point,
  type Rotation,
  type ViewFrame,
  type ViewLayout,
  type ViewState,
} from '../features/evidence-lens/viewer/viewTransform';
import {
  boxFromPoints,
  defaultBox,
  isTooSmall,
  moveBox,
  resizeBox,
} from '../features/evidence-lens/viewer/locateBox';

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function frameOf(imageW: number, imageH: number, viewportW: number, viewportH: number): ViewFrame {
  return { imageW, imageH, viewportW, viewportH };
}

/** The axis-aligned viewport rectangle covered by an image-pixel rectangle. */
function clientRect(px: BoundingBox, view: ViewLayout): Rect {
  const corners = [
    { x: px.x, y: px.y },
    { x: px.x + px.width, y: px.y },
    { x: px.x, y: px.y + px.height },
    { x: px.x + px.width, y: px.y + px.height },
  ].map((p) => imageToClient(p, view));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

function imageRect(state: ViewState, frame: ViewFrame): Rect {
  return clientRect({ x: 0, y: 0, width: frame.imageW, height: frame.imageH }, layout(state, frame));
}

function expectPoint(actual: Point, expected: Point, eps = 1e-9) {
  expect(Math.abs(actual.x - expected.x)).toBeLessThan(eps);
  expect(Math.abs(actual.y - expected.y)).toBeLessThan(eps);
}

function expectRect(actual: Rect, expected: Rect, eps = 1e-6) {
  expect(actual.left).toBeCloseTo(expected.left, 6);
  expect(actual.top).toBeCloseTo(expected.top, 6);
  expect(Math.abs(actual.width - expected.width)).toBeLessThan(eps);
  expect(Math.abs(actual.height - expected.height)).toBeLessThan(eps);
}

/**
 * Independent reference: where a normalized box of the image appears inside the displayed image after a clockwise
 * view rotation, as normalized coordinates of the displayed (rotated) image.
 */
function rotateNormalized(box: BoundingBox, rotation: Rotation): BoundingBox {
  const { x, y, width: w, height: h } = box;
  switch (rotation) {
    case 0:
      return { x, y, width: w, height: h };
    case 90:
      return { x: 1 - y - h, y: x, width: h, height: w };
    case 180:
      return { x: 1 - x - w, y: 1 - y - h, width: w, height: h };
    case 270:
      return { x: y, y: 1 - x - w, width: h, height: w };
  }
}

const VIEWPORTS: Array<[number, number]> = [
  [800, 560],
  [360, 640],
  [1920, 1080],
];

describe('fit', () => {
  it.each([
    ['portrait image, landscape viewport', 1000, 2000, 800, 560, { left: 260, top: 0, width: 280, height: 560 }],
    ['landscape image, landscape viewport', 2000, 1000, 800, 560, { left: 0, top: 80, width: 800, height: 400 }],
    ['square image, landscape viewport', 1000, 1000, 800, 560, { left: 120, top: 0, width: 560, height: 560 }],
    ['portrait image, portrait viewport', 1000, 2000, 360, 640, { left: 20, top: 0, width: 320, height: 640 }],
    ['landscape image, portrait viewport', 2000, 1000, 360, 640, { left: 0, top: 230, width: 360, height: 180 }],
    ['square image, portrait viewport', 1000, 1000, 360, 640, { left: 0, top: 140, width: 360, height: 360 }],
  ])('%s: whole image visible, centred, letterboxed', (_name, w, h, vw, vh, expected) => {
    const frame = frameOf(w, h, vw, vh);
    const state = fit(w, h, 0);
    expect(state).toEqual({ zoom: 1, cx: w / 2, cy: h / 2, rotation: 0 });
    expectRect(imageRect(state, frame), expected);
  });

  it('fits the rotated image: a portrait page turned 90° fills a landscape viewport like a landscape page', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    expect(rotatedSize(1000, 2000, 90)).toEqual({ width: 2000, height: 1000 });
    expect(rotatedSize(1000, 2000, 180)).toEqual({ width: 1000, height: 2000 });
    expect(fitScale(frame, 90)).toBeCloseTo(0.4, 12);
    expectRect(imageRect(fit(1000, 2000, 90), frame), { left: 0, top: 80, width: 800, height: 400 });
    expectRect(imageRect(fit(1000, 2000, 270), frame), { left: 0, top: 80, width: 800, height: 400 });
    expectRect(imageRect(fit(1000, 2000, 180), frame), { left: 260, top: 0, width: 280, height: 560 });
  });

  it('puts the image top-left corner where a clockwise rotation puts it', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    expectPoint(imageToClient({ x: 0, y: 0 }, layout(fit(1000, 2000, 0), frame)), { x: 260, y: 0 });
    expectPoint(imageToClient({ x: 0, y: 0 }, layout(fit(1000, 2000, 90), frame)), { x: 800, y: 80 });
    expectPoint(imageToClient({ x: 0, y: 0 }, layout(fit(1000, 2000, 180), frame)), { x: 540, y: 560 });
    expectPoint(imageToClient({ x: 0, y: 0 }, layout(fit(1000, 2000, 270), frame)), { x: 0, y: 480 });
  });

  it('produces one CSS matrix for the image wrapper', () => {
    const view = layout(fit(1000, 2000, 0), frameOf(1000, 2000, 800, 560));
    expect(view.transform).toMatch(/^matrix\(/);
    expect(view.scale).toBeCloseTo(0.28, 12);
    expect(view.matrix.e).toBeCloseTo(260, 9);
    expect(view.matrix.f).toBeCloseTo(0, 9);
  });
});

describe('client <-> image', () => {
  const points: Point[] = [
    { x: 0, y: 0 },
    { x: 1000, y: 2000 },
    { x: 123.456, y: 1789.01 },
  ];

  for (const [vw, vh] of VIEWPORTS) {
    for (const rotation of ROTATIONS) {
      it(`round-trips exactly at ${vw}x${vh}, rotation ${rotation}`, () => {
        const frame = frameOf(1000, 2000, vw, vh);
        const states: ViewState[] = [
          fit(1000, 2000, rotation),
          zoomAt(fit(1000, 2000, rotation), 3.2, { x: vw * 0.3, y: vh * 0.7 }, frame),
          { zoom: 7.5, cx: 640.25, cy: 311.5, rotation },
        ];
        for (const state of states) {
          const view = layout(state, frame);
          for (const p of points) {
            expectPoint(clientToImage(imageToClient(p, view), view), p);
            expectPoint(imageToClient(clientToImage(p, view), view), p);
          }
        }
      });
    }
  }

  it('maps the viewport centre to (cx, cy)', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    for (const rotation of ROTATIONS) {
      const view = layout({ zoom: 2, cx: 300, cy: 700, rotation }, frame);
      expectPoint(clientToImage({ x: 400, y: 280 }, view), { x: 300, y: 700 });
    }
  });
});

describe('zoomAt', () => {
  it('keeps the image point under the anchor fixed, in every rotation', () => {
    for (const [vw, vh] of VIEWPORTS) {
      const frame = frameOf(1000, 2000, vw, vh);
      for (const rotation of ROTATIONS) {
        const start: ViewState = { zoom: 2, cx: 520, cy: 980, rotation };
        const anchor = { x: vw * 0.4, y: vh * 0.35 };
        const under = clientToImage(anchor, layout(start, frame));
        const zoomedIn = zoomAt(start, 1.5, anchor, frame);
        expect(zoomedIn.zoom).toBeCloseTo(3, 12);
        expectPoint(imageToClient(under, layout(zoomedIn, frame)), anchor);
        const zoomedOut = zoomAt(zoomedIn, 0.8, anchor, frame);
        expect(zoomedOut.zoom).toBeCloseTo(2.4, 12);
        expectPoint(imageToClient(under, layout(zoomedOut, frame)), anchor);
      }
    }
  });

  it('clamps the zoom to [1, 8] and recentres at 1', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    const max = zoomAt(fit(1000, 2000), 100, { x: 10, y: 10 }, frame);
    expect(max.zoom).toBe(MAX_ZOOM);
    const min = zoomAt(max, 0.0001, { x: 10, y: 10 }, frame);
    expect(min).toEqual(fit(1000, 2000));
    expect(zoomBy(fit(1000, 2000), 0.5, frame)).toEqual(fit(1000, 2000));
  });

  it('zooms about the viewport centre for buttons and keys', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    const state = zoomBy({ zoom: 2, cx: 400, cy: 900, rotation: 0 }, 1.25, frame);
    expect(state.zoom).toBeCloseTo(2.5, 12);
    expect(state.cx).toBeCloseTo(400, 9);
    expect(state.cy).toBeCloseTo(900, 9);
  });
});

describe('panBy', () => {
  it('keeps the image centred at zoom 1', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    for (const rotation of ROTATIONS) {
      expect(panBy(fit(1000, 2000, rotation), 300, -200, frame)).toEqual(fit(1000, 2000, rotation));
    }
  });

  it('moves the image with the pointer inside the allowed range', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    for (const rotation of ROTATIONS) {
      const start: ViewState = { zoom: 3, cx: 500, cy: 1000, rotation };
      const before = imageRect(start, frame);
      const after = imageRect(panBy(start, 25, -40, frame), frame);
      expect(after.left - before.left).toBeCloseTo(25, 9);
      expect(after.top - before.top).toBeCloseTo(-40, 9);
    }
  });

  it('never lets the image leave the viewport: at least 20% stays covered on each axis', () => {
    for (const [vw, vh] of VIEWPORTS) {
      const frame = frameOf(1000, 2000, vw, vh);
      for (const rotation of ROTATIONS) {
        const zoomed = zoomBy(fit(1000, 2000, rotation), 4, frame);
        for (const [dx, dy] of [
          [1e6, 1e6],
          [-1e6, -1e6],
          [1e6, -1e6],
        ] as const) {
          const r = imageRect(panBy(zoomed, dx, dy, frame), frame);
          const coverX = Math.min(r.left + r.width, vw) - Math.max(r.left, 0);
          const coverY = Math.min(r.top + r.height, vh) - Math.max(r.top, 0);
          const needX = Math.min(r.width, MIN_COVER * vw);
          const needY = Math.min(r.height, MIN_COVER * vh);
          expect(coverX).toBeGreaterThanOrEqual(needX - 1e-6);
          expect(coverY).toBeGreaterThanOrEqual(needY - 1e-6);
          // The clamp binds exactly at the limit, it does not snap back further than needed.
          expect(coverX).toBeCloseTo(needX, 6);
          expect(coverY).toBeCloseTo(needY, 6);
        }
      }
    }
  });

  it('glides back to the centred view as the zoom returns to 1', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    const panned = panBy(zoomBy(fit(1000, 2000), 3, frame), 1e6, 0, frame);
    const near = zoomBy(panned, 1.1 / 3, frame);
    const nearer = zoomBy(near, 1.05 / 1.1, frame);
    const offset = (s: ViewState) => Math.abs(s.cx - 500);
    expect(offset(nearer)).toBeLessThan(offset(near));
    expect(zoomBy(nearer, 0.5, frame)).toEqual(fit(1000, 2000));
  });
});

describe('rotateView', () => {
  it('turns 90° clockwise about the image point at the centre and keeps the zoom', () => {
    const frame = frameOf(1000, 2000, 800, 560);
    let state: ViewState = { zoom: 3, cx: 420, cy: 1100, rotation: 0 };
    for (const expected of [90, 180, 270, 0] as const) {
      state = rotateView(state, frame);
      expect(state.rotation).toBe(expected);
      expect(state.zoom).toBe(3);
      expectPoint(clientToImage({ x: 400, y: 280 }, layout(state, frame)), { x: 420, y: 1100 });
    }
  });
});

describe('focusOn', () => {
  const frame = frameOf(1000, 2000, 800, 560);

  it('shows a medium box at 45% of the viewport smaller side, centred', () => {
    // 300 x 100 px; at fit (scale 0.28) the larger side is 84 px; 45% of 560 = 252 px -> zoom 3.
    const box = { x: 0.35, y: 0.475, width: 0.3, height: 0.05 };
    const state = focusOn(box, frame, 0);
    expect(state.zoom).toBeCloseTo(3, 9);
    const r = clientRect(boxToPixels(box, 1000, 2000), layout(state, frame));
    expect(Math.max(r.width, r.height)).toBeCloseTo(0.45 * 560, 6);
    expectPoint({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, { x: 400, y: 280 }, 1e-6);
  });

  it('never zooms beyond 4 for a tiny box and never below 1 for a large one', () => {
    expect(focusOn({ x: 0.5, y: 0.5, width: 0.001, height: 0.001 }, frame, 0).zoom).toBe(MAX_FOCUS_ZOOM);
    expect(focusOn({ x: 0.5, y: 0.5, width: 0, height: 0 }, frame, 0).zoom).toBe(MAX_FOCUS_ZOOM);
    const large = focusOn({ x: 0.05, y: 0.1, width: 0.9, height: 0.5 }, frame, 0);
    expect(large).toEqual(fit(1000, 2000, 0));
  });

  it('respects the rotation when sizing the box', () => {
    for (const rotation of ROTATIONS) {
      const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.03 };
      const state = focusOn(box, frame, rotation);
      expect(state.rotation).toBe(rotation);
      const r = clientRect(boxToPixels(box, 1000, 2000), layout(state, frame));
      expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(0.45 * 560 + 1e-6);
      expect(state.zoom).toBeGreaterThanOrEqual(1);
      expect(state.zoom).toBeLessThanOrEqual(MAX_FOCUS_ZOOM);
    }
  });

  it('centres a box in a corner of the page (the pan clamp allows it when zoomed in)', () => {
    const box = { x: 0, y: 0, width: 0.04, height: 0.01 };
    const state = focusOn(box, frame, 0);
    expect(state.zoom).toBe(MAX_FOCUS_ZOOM);
    const r = clientRect(boxToPixels(box, 1000, 2000), layout(state, frame));
    expectPoint({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, { x: 400, y: 280 }, 1e-6);
    expect(clampView(state, frame)).toEqual(state);
  });

  it('falls back to the fitted view for an unusable box', () => {
    expect(focusOn({ x: Number.NaN, y: 0, width: 0.1, height: 0.1 }, frame, 90)).toEqual(fit(1000, 2000, 90));
    expect(focusOn({ x: 0.1, y: 0.1, width: -0.1, height: 0.1 }, frame, 0)).toEqual(fit(1000, 2000, 0));
  });
});

describe('overlay alignment (the proof)', () => {
  // The overlay is an SVG rect in an <svg viewBox="0 0 W H"> that fills a W x H px wrapper, so its user units are
  // image pixels; the wrapper carries the layout matrix. The rectangle it lands on must be exactly the part of the
  // displayed image that the normalized box marks, at every display size, rotation and zoom.
  const boxes: BoundingBox[] = [
    { x: 0.12, y: 0.63, width: 0.31, height: 0.05 },
    { x: 0, y: 0, width: 1, height: 1 },
    { x: 0.7, y: 0.02, width: 0.25, height: 0.2 },
  ];
  const images: Array<[number, number]> = [
    [1000, 2000],
    [3024, 4032],
    [1600, 900],
  ];

  for (const [vw, vh] of VIEWPORTS) {
    for (const rotation of ROTATIONS) {
      it(`matches the marked image region at ${vw}x${vh}, rotation ${rotation}`, () => {
        for (const [w, h] of images) {
          const frame = frameOf(w, h, vw, vh);
          const states: ViewState[] = [
            fit(w, h, rotation),
            zoomAt(fit(w, h, rotation), 2.5, { x: vw * 0.25, y: vh * 0.6 }, frame),
            panBy(zoomBy(fit(w, h, rotation), 6, frame), -137, 59, frame),
          ];
          for (const state of states) {
            const view = layout(state, frame);
            const shown = clientRect({ x: 0, y: 0, width: w, height: h }, view);
            for (const box of boxes) {
              const overlay = clientRect(boxToPixels(box, w, h), view);
              const n = rotateNormalized(box, rotation);
              expectRect(overlay, {
                left: shown.left + n.x * shown.width,
                top: shown.top + n.y * shown.height,
                width: n.width * shown.width,
                height: n.height * shown.height,
              });
            }
          }
        }
      });
    }
  }
});

describe('locate box helpers', () => {
  it('places a 20% x 8% box centred, inside the image', () => {
    expect(defaultBox()).toEqual({ x: 0.4, y: 0.46, width: 0.2, height: 0.08 });
    expect(defaultBox(0.99, 0.01)).toEqual({ x: 0.8, y: 0, width: 0.2, height: 0.08 });
  });

  it('builds a normalized box from two corners in any order, clamped to the image', () => {
    expect(boxFromPoints({ x: 600, y: 900 }, { x: 100, y: 500 }, 1000, 2000)).toEqual({
      x: 0.1,
      y: 0.25,
      width: 0.5,
      height: 0.2,
    });
    expect(boxFromPoints({ x: -50, y: -10 }, { x: 2000, y: 100 }, 1000, 2000)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 0.05,
    });
  });

  it('moves and resizes in steps without leaving the image', () => {
    const box = defaultBox();
    expect(moveBox(box, 0.01, 0.05)).toEqual({ x: 0.41, y: 0.51, width: 0.2, height: 0.08 });
    expect(moveBox(box, 5, -5)).toEqual({ x: 0.8, y: 0, width: 0.2, height: 0.08 });
    expect(resizeBox(box, 0.01, -0.01)).toEqual({ x: 0.4, y: 0.46, width: 0.21, height: 0.07 });
    expect(resizeBox(box, 5, -5)).toEqual({ x: 0.4, y: 0.46, width: 0.6, height: 0.001 });
  });

  it('refuses boxes smaller than 0.5% of a dimension', () => {
    expect(isTooSmall({ x: 0, y: 0, width: 0.004, height: 0.5 })).toBe(true);
    expect(isTooSmall({ x: 0, y: 0, width: 0.5, height: 0.0049 })).toBe(true);
    expect(isTooSmall({ x: 0, y: 0, width: 0.005, height: 0.005 })).toBe(false);
    expect(isTooSmall({ x: 0, y: 0, width: Number.NaN, height: 0.5 })).toBe(true);
  });
});
