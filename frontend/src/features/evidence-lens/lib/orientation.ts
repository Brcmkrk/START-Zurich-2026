import type { BoundingBox, NormalizedPoint } from '../model';

/**
 * EXIF orientation of an uploaded page and the mapping from the stored (raw) pixel frame to the frame the browser
 * displays. The browser applies the EXIF orientation when it draws a JPEG (CSS `image-orientation: from-image`, the
 * default), so a box given in raw pixels must be mapped before it is drawn over the displayed image.
 *
 * The bytes come from an untrusted upload: every read is bounds-checked and malformed input gives null (unknown),
 * never an exception and never a guessed orientation.
 */

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** How many leading bytes of a file are read to find the orientation. */
export const EXIF_READ_LIMIT = 131072;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const ORIENTATION_TAG = 0x0112;
const TIFF_SHORT = 3;
const TIFF_LONG = 4;

function isOrientation(v: number): v is ExifOrientation {
  return Number.isInteger(v) && v >= 1 && v <= 8;
}

/**
 * Reads the orientation from a TIFF header (the payload of a JPEG APP1 "Exif" segment) that starts at `start` and
 * must end before `end`. 1 when IFD0 has no orientation tag; null when the header is unreadable or the value is not
 * 1..8.
 */
function readTiffOrientation(view: DataView, start: number, end: number): ExifOrientation | null {
  if (start + 8 > end) return null;
  const order = view.getUint16(start, false);
  let little: boolean;
  if (order === 0x4949) little = true;
  else if (order === 0x4d4d) little = false;
  else return null;
  if (view.getUint16(start + 2, little) !== 42) return null;
  const ifdOffset = view.getUint32(start + 4, little);
  const ifd = start + ifdOffset;
  if (ifdOffset < 8 || ifd + 2 > end) return null;
  const count = view.getUint16(ifd, little);
  if (ifd + 2 + count * 12 > end) return null;
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (view.getUint16(entry, little) !== ORIENTATION_TAG) continue;
    const type = view.getUint16(entry + 2, little);
    const valueCount = view.getUint32(entry + 4, little);
    if (valueCount !== 1) return null;
    let value: number;
    if (type === TIFF_SHORT) value = view.getUint16(entry + 8, little);
    else if (type === TIFF_LONG) value = view.getUint32(entry + 8, little);
    else return null;
    return isOrientation(value) ? value : null;
  }
  return 1;
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  if (at + prefix.length > bytes.length) return false;
  return prefix.every((b, i) => bytes[at + i] === b);
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const; // "Exif\0\0"

function readJpegOrientation(view: DataView, bytes: Uint8Array): ExifOrientation | null {
  const len = bytes.length;
  let pos = 2; // after SOI (FF D8)
  while (pos < len) {
    if (bytes[pos] !== 0xff) return null;
    // Fill bytes: any number of 0xFF before the marker code.
    while (pos < len && bytes[pos] === 0xff) pos += 1;
    if (pos >= len) return null;
    const marker = bytes[pos]!;
    pos += 1;
    // Start of scan or end of image before any Exif segment: the file has no orientation tag.
    if (marker === 0xda || marker === 0xd9) return 1;
    // Markers without a length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0x00) return null;
    if (pos + 2 > len) return null;
    const segLength = view.getUint16(pos, false);
    if (segLength < 2) return null;
    const dataStart = pos + 2;
    const segEnd = pos + segLength;
    if (marker === 0xe1 && hasPrefix(bytes, EXIF_HEADER, dataStart)) {
      // The Exif payload must lie inside both the segment and the bytes read.
      if (segEnd > len) return null;
      return readTiffOrientation(view, dataStart + EXIF_HEADER.length, segEnd);
    }
    if (segEnd > len) return null; // truncated before the scan: unknown
    pos = segEnd;
  }
  return null;
}

/**
 * EXIF orientation of a JPEG (APP1 Exif, IFD0 tag 0x0112, both byte orders). 1 for a JPEG without the tag and for a
 * PNG; null for anything unreadable, truncated before the answer, or not a JPEG/PNG.
 */
export function readExifOrientationFromBuffer(buf: ArrayBuffer): ExifOrientation | null {
  try {
    // No instanceof check: buffers from another realm (a worker, jsdom) are valid too.
    const bytes = ArrayBuffer.isView(buf)
      ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
      : new Uint8Array(buf);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (hasPrefix(bytes, PNG_SIGNATURE)) return 1;
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return readJpegOrientation(view, bytes);
    }
    return null;
  } catch {
    return null;
  }
}

function readBlobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (result !== null && typeof result !== 'string') resolve(result);
      else reject(new Error('unexpected FileReader result'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsArrayBuffer(blob);
  });
}

/** Orientation of an uploaded file, from at most its first 128 KiB. Never rejects: unreadable gives null. */
export async function readExifOrientation(file: Blob): Promise<ExifOrientation | null> {
  try {
    const head = await readBlobBytes(file.slice(0, EXIF_READ_LIMIT));
    return readExifOrientationFromBuffer(head);
  } catch {
    return null;
  }
}

/**
 * Maps a point in the stored (raw) frame to the displayed frame, both normalized (0..1). The displayed frame is the
 * raw image with the EXIF transformation applied:
 * 1 none, 2 mirror horizontal, 3 rotate 180, 4 mirror vertical, 5 transpose, 6 rotate 90 CW, 7 transverse,
 * 8 rotate 270 CW.
 */
export function rawToDisplayedPoint(p: NormalizedPoint, o: ExifOrientation): NormalizedPoint {
  const [x, y] = p;
  switch (o) {
    case 1:
      return [x, y];
    case 2:
      return [1 - x, y];
    case 3:
      return [1 - x, 1 - y];
    case 4:
      return [x, 1 - y];
    case 5:
      return [y, x];
    case 6:
      return [1 - y, x];
    case 7:
      return [1 - y, 1 - x];
    case 8:
      return [y, 1 - x];
  }
}

/** Maps a normalized box from the raw frame to the displayed frame (every case is axis-aligned, so exact). */
export function rawToDisplayedBox(b: BoundingBox, o: ExifOrientation): BoundingBox {
  const [ax, ay] = rawToDisplayedPoint([b.x, b.y], o);
  const [bx, by] = rawToDisplayedPoint([b.x + b.width, b.y + b.height], o);
  const x = Math.min(ax, bx);
  const y = Math.min(ay, by);
  return { x, y, width: Math.max(ax, bx) - x, height: Math.max(ay, by) - y };
}
