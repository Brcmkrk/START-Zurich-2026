import { describe, expect, it, vi } from 'vitest';
import {
  EXIF_READ_LIMIT,
  rawToDisplayedBox,
  rawToDisplayedPoint,
  readExifOrientation,
  readExifOrientationFromBuffer,
  type ExifOrientation,
} from '../features/evidence-lens/lib/orientation';

// ---------------------------------------------------------------------------------------------------------------
// Tiny synthetic JPEG/PNG headers (no image data beyond what the parser reads)

type Order = 'II' | 'MM';
interface Entry {
  tag: number;
  type: number;
  count: number;
  value: number;
}

function tiff(order: Order, entries: Entry[], opts: { magic?: number; ifdOffset?: number } = {}): Uint8Array {
  const little = order === 'II';
  const bytes = new Uint8Array(8 + 2 + entries.length * 12 + 4);
  const v = new DataView(bytes.buffer);
  bytes[0] = order.charCodeAt(0);
  bytes[1] = order.charCodeAt(1);
  v.setUint16(2, opts.magic ?? 42, little);
  v.setUint32(4, opts.ifdOffset ?? 8, little);
  v.setUint16(8, entries.length, little);
  entries.forEach((e, i) => {
    const o = 10 + i * 12;
    v.setUint16(o, e.tag, little);
    v.setUint16(o + 2, e.type, little);
    v.setUint32(o + 4, e.count, little);
    if (e.type === 3) v.setUint16(o + 8, e.value, little);
    else v.setUint32(o + 8, e.value, little);
  });
  return bytes;
}

const orientationEntry = (value: number, type = 3): Entry => ({ tag: 0x0112, type, count: 1, value });
const widthEntry: Entry = { tag: 0x0100, type: 3, count: 1, value: 640 };

function concat(...parts: (Uint8Array | number[])[]): Uint8Array {
  const arrays = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

function segment(marker: number, payload: Uint8Array | number[]): Uint8Array {
  const body = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
  const len = body.length + 2;
  return concat([0xff, marker, len >> 8, len & 0xff], body);
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const SOI = [0xff, 0xd8];
const APP0_JFIF = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const SOS_AND_DATA = concat(segment(0xda, [1, 1, 0, 0, 0x3f, 0]), [0x12, 0x34, 0x56, 0xff, 0xd9]);

function exifApp1(t: Uint8Array): Uint8Array {
  return segment(0xe1, concat([...ascii('Exif'), 0, 0], t));
}

function jpegWithOrientation(order: Order, value: number, withJfif = false): Uint8Array {
  return concat(SOI, withJfif ? APP0_JFIF : [], exifApp1(tiff(order, [widthEntry, orientationEntry(value)])), SOS_AND_DATA);
}

const buf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;
const ORIENTATIONS: ExifOrientation[] = [1, 2, 3, 4, 5, 6, 7, 8];

describe('readExifOrientationFromBuffer', () => {
  it.each(ORIENTATIONS)('reads orientation %i in both byte orders', (o) => {
    expect(readExifOrientationFromBuffer(buf(jpegWithOrientation('II', o)))).toBe(o);
    expect(readExifOrientationFromBuffer(buf(jpegWithOrientation('MM', o)))).toBe(o);
    expect(readExifOrientationFromBuffer(buf(jpegWithOrientation('MM', o, true)))).toBe(o);
  });

  it('accepts a LONG orientation value as written by some encoders', () => {
    const bytes = concat(SOI, exifApp1(tiff('II', [orientationEntry(6, 4)])), SOS_AND_DATA);
    expect(readExifOrientationFromBuffer(buf(bytes))).toBe(6);
  });

  it('gives 1 for a JPEG without the tag and for a PNG', () => {
    expect(readExifOrientationFromBuffer(buf(concat(SOI, exifApp1(tiff('MM', [widthEntry])), SOS_AND_DATA)))).toBe(1);
    expect(readExifOrientationFromBuffer(buf(concat(SOI, APP0_JFIF, SOS_AND_DATA)))).toBe(1);
    const xmp = segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x/>'));
    expect(readExifOrientationFromBuffer(buf(concat(SOI, xmp, SOS_AND_DATA)))).toBe(1);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii('IHDR')]);
    expect(readExifOrientationFromBuffer(buf(png))).toBe(1);
  });

  it('gives null for files that are neither JPEG nor PNG', () => {
    expect(readExifOrientationFromBuffer(new ArrayBuffer(0))).toBeNull();
    expect(readExifOrientationFromBuffer(buf(Uint8Array.from(ascii('GIF89a\0\0\0\0'))))).toBeNull();
    expect(readExifOrientationFromBuffer(buf(Uint8Array.from([0xff, 0xd8])))).toBeNull();
    expect(readExifOrientationFromBuffer(buf(Uint8Array.from([0x89, 0x50, 0x4e, 0x47])))).toBeNull();
  });

  it('gives null for an out-of-range orientation value or a malformed entry', () => {
    for (const value of [0, 9, 0xffff]) {
      expect(readExifOrientationFromBuffer(buf(jpegWithOrientation('II', value)))).toBeNull();
    }
    const twoValues = concat(SOI, exifApp1(tiff('II', [{ tag: 0x0112, type: 3, count: 2, value: 6 }])), SOS_AND_DATA);
    expect(readExifOrientationFromBuffer(buf(twoValues))).toBeNull();
    const asciiType = concat(SOI, exifApp1(tiff('II', [{ tag: 0x0112, type: 2, count: 1, value: 6 }])), SOS_AND_DATA);
    expect(readExifOrientationFromBuffer(buf(asciiType))).toBeNull();
  });

  it('gives null for a malformed TIFF header', () => {
    const badOrder = tiff('II', [orientationEntry(6)]);
    badOrder[0] = 0x58;
    badOrder[1] = 0x58;
    expect(readExifOrientationFromBuffer(buf(concat(SOI, exifApp1(badOrder), SOS_AND_DATA)))).toBeNull();
    const badMagic = tiff('MM', [orientationEntry(6)], { magic: 43 });
    expect(readExifOrientationFromBuffer(buf(concat(SOI, exifApp1(badMagic), SOS_AND_DATA)))).toBeNull();
    const farIfd = tiff('II', [orientationEntry(6)], { ifdOffset: 5000 });
    expect(readExifOrientationFromBuffer(buf(concat(SOI, exifApp1(farIfd), SOS_AND_DATA)))).toBeNull();
    const hugeCount = tiff('II', [orientationEntry(6)]);
    new DataView(hugeCount.buffer).setUint16(8, 0xffff, true);
    expect(readExifOrientationFromBuffer(buf(concat(SOI, exifApp1(hugeCount), SOS_AND_DATA)))).toBeNull();
  });

  it('gives null for broken JPEG segments', () => {
    expect(readExifOrientationFromBuffer(buf(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01])))).toBeNull();
    expect(readExifOrientationFromBuffer(buf(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x40, 0x00, 1, 2, 3])))).toBeNull();
    expect(readExifOrientationFromBuffer(buf(Uint8Array.from([0xff, 0xd8, 0x00, 0xe0, 0x00, 0x04, 1, 2])))).toBeNull();
  });

  it('never throws on any truncation and never reports a value it did not read', () => {
    for (const order of ['II', 'MM'] as const) {
      const full = jpegWithOrientation(order, 6, true);
      const exifEnd = SOI.length + APP0_JFIF.length + exifApp1(tiff(order, [widthEntry, orientationEntry(6)])).length;
      for (let n = 0; n < full.length; n += 1) {
        const result = readExifOrientationFromBuffer(buf(full.slice(0, n)));
        expect(result).toBe(n >= exifEnd ? 6 : null);
      }
    }
  });

  it('never throws on random bytes behind a JPEG marker', () => {
    let seed = 12345;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed & 0xff;
    };
    for (let i = 0; i < 300; i += 1) {
      const bytes = concat(SOI, [0xff], Array.from({ length: 1 + (i % 64) }, next));
      const result = readExifOrientationFromBuffer(buf(bytes));
      expect(result === null || ORIENTATIONS.includes(result)).toBe(true);
    }
  });
});

describe('readExifOrientation (Blob)', () => {
  it('reads only the first 128 KiB of a file', async () => {
    const file = new Blob([buf(jpegWithOrientation('MM', 8)), new Uint8Array(200_000)], { type: 'image/jpeg' });
    const slice = vi.spyOn(file, 'slice');
    await expect(readExifOrientation(file)).resolves.toBe(8);
    expect(slice).toHaveBeenCalledWith(0, EXIF_READ_LIMIT);
    expect(EXIF_READ_LIMIT).toBe(131072);
  });

  it('falls back to FileReader when Blob.arrayBuffer is missing', async () => {
    const head = new Blob([buf(jpegWithOrientation('II', 3))]);
    Object.defineProperty(head, 'arrayBuffer', { value: undefined });
    const file = { slice: () => head } as unknown as Blob;
    await expect(readExifOrientation(file)).resolves.toBe(3);
  });

  it('resolves null for unreadable files instead of rejecting', async () => {
    await expect(readExifOrientation(new Blob(['plain text']))).resolves.toBeNull();
    const failing = { slice: () => ({ arrayBuffer: () => Promise.reject(new Error('io')) }) } as unknown as Blob;
    await expect(readExifOrientation(failing)).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Raw -> displayed mapping, checked against an oracle built directly from the EXIF definition
// ("the 0th row is the visual ..., the 0th column is the visual ...").

type Side = 'top' | 'bottom' | 'left' | 'right';
const EXIF_SIDES: Record<ExifOrientation, [row0: Side, col0: Side]> = {
  1: ['top', 'left'],
  2: ['top', 'right'],
  3: ['bottom', 'right'],
  4: ['bottom', 'left'],
  5: ['left', 'top'],
  6: ['right', 'top'],
  7: ['right', 'bottom'],
  8: ['left', 'bottom'],
};

/** Displayed pixel (and displayed size) of raw pixel (c, r) in a W x H raw image. */
function oracle(o: ExifOrientation, c: number, r: number, W: number, H: number) {
  const [row0, col0] = EXIF_SIDES[o];
  const rowsAlongX = row0 === 'left' || row0 === 'right';
  const DW = rowsAlongX ? H : W;
  const DH = rowsAlongX ? W : H;
  let dx = 0;
  let dy = 0;
  if (row0 === 'top') dy = r;
  if (row0 === 'bottom') dy = H - 1 - r;
  if (row0 === 'left') dx = r;
  if (row0 === 'right') dx = H - 1 - r;
  if (col0 === 'left') dx = c;
  if (col0 === 'right') dx = W - 1 - c;
  if (col0 === 'top') dy = c;
  if (col0 === 'bottom') dy = W - 1 - c;
  return { dx, dy, DW, DH };
}

describe('rawToDisplayedPoint / rawToDisplayedBox', () => {
  it.each(ORIENTATIONS)('orientation %i matches the EXIF definition for every pixel of a 5 x 3 image', (o) => {
    const W = 5;
    const H = 3;
    for (let r = 0; r < H; r += 1) {
      for (let c = 0; c < W; c += 1) {
        const { dx, dy, DW, DH } = oracle(o, c, r, W, H);
        const [x, y] = rawToDisplayedPoint([(c + 0.5) / W, (r + 0.5) / H], o);
        expect(x).toBeCloseTo((dx + 0.5) / DW, 12);
        expect(y).toBeCloseTo((dy + 0.5) / DH, 12);
      }
    }
  });

  const CORNER: Record<ExifOrientation, [number, number]> = {
    1: [0, 0],
    2: [1, 0],
    3: [1, 1],
    4: [0, 1],
    5: [0, 0],
    6: [1, 0],
    7: [1, 1],
    8: [0, 1],
  };
  const BOX: Record<ExifOrientation, [number, number, number, number]> = {
    1: [0.1, 0.2, 0.3, 0.1],
    2: [0.6, 0.2, 0.3, 0.1],
    3: [0.6, 0.7, 0.3, 0.1],
    4: [0.1, 0.7, 0.3, 0.1],
    5: [0.2, 0.1, 0.1, 0.3],
    6: [0.7, 0.1, 0.1, 0.3],
    7: [0.7, 0.6, 0.1, 0.3],
    8: [0.2, 0.6, 0.1, 0.3],
  };

  it.each(ORIENTATIONS)('orientation %i: raw top-left corner and a box', (o) => {
    expect(rawToDisplayedPoint([0, 0], o)).toEqual(CORNER[o]);
    const box = rawToDisplayedBox({ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }, o);
    const [x, y, w, h] = BOX[o];
    expect(box.x).toBeCloseTo(x, 12);
    expect(box.y).toBeCloseTo(y, 12);
    expect(box.width).toBeCloseTo(w, 12);
    expect(box.height).toBeCloseTo(h, 12);
  });

  it('orientation 6: the raw top row is shown as the right-hand column', () => {
    const topRow = rawToDisplayedBox({ x: 0, y: 0, width: 1, height: 0.1 }, 6);
    expect(topRow.x).toBeCloseTo(0.9, 12);
    expect(topRow.y).toBe(0);
    expect(topRow.width).toBeCloseTo(0.1, 12);
    expect(topRow.height).toBe(1);
  });
});
