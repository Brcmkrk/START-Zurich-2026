import type { RecordDraft } from '../../assessment/model';
import {
  EVIDENCE_FIELDS,
  type BoundingBox,
  type EvidenceField,
  type EvidenceRegion,
  type FieldEvidence,
  type LocationPrecision,
  type NormalizedPoint,
  type OcrFrame,
  type OcrToken,
  type RecordEvidence,
} from '../model';
import { EDGE_TOLERANCE, checkNormalizedBox, normalizeBoundingBox, toPixelBox, unionBoxes } from './geometry';
import { matchText, type TokenMatch } from './matching';
import { rawToDisplayedBox, rawToDisplayedPoint, type ExifOrientation } from './orientation';

/**
 * Builders of RecordEvidence from what a source actually supplies. Nothing is estimated: when a supplied box cannot
 * be used, the reason is reported (`unusable`) and no region is shown.
 */

export interface ImageInfo {
  id: string;
  /** 1-based page in upload order. */
  page: number;
  /** null = not read yet, or unreadable. */
  orientation: ExifOrientation | null;
}

/**
 * Evidence of a record as the booklet reader returned it: at most one row box (contract `crop`, kept in
 * meta.region), estimated by the reader's vision model, in fractions of the whole uploaded image. The reader gives no
 * field boxes, so `fields` is empty.
 *
 * The reader does not say whether its box refers to the raw pixels or to the EXIF-rotated image, so a box on an image
 * whose orientation is not known to be 1 is dropped as `orientation_unknown`. `image` must be the record's image
 * (same id as meta.image_id); undefined or another image gives `image_missing`.
 */
export function evidenceFromRecord(record: RecordDraft, image: ImageInfo | undefined): RecordEvidence {
  const recordId = record.temporary_record_id;
  const meta = record.meta;
  const base = { recordId, fields: [], recordRegions: [], recordCandidates: [], demo: meta.extraction_source === 'demo' };
  if (meta.origin === 'manual' || meta.image_id === null) {
    return { ...base, imageId: null, pageIndex: null, unusable: null };
  }
  const imageId = meta.image_id;
  // An image under another key is not the record's image: never draw the record's box over it.
  if (image === undefined || image.id !== imageId) {
    return { ...base, imageId, pageIndex: record.source_page, unusable: 'image_missing' };
  }
  const pageIndex = record.source_page ?? image.page;
  const located = { ...base, imageId, pageIndex };
  const region = meta.region;
  if (region === null || (region.x === 0 && region.y === 0 && region.w === 0 && region.h === 0)) {
    return { ...located, unusable: 'none_supplied' };
  }
  const check = checkNormalizedBox({ x: region.x, y: region.y, width: region.w, height: region.h });
  if (!check.ok) return { ...located, unusable: 'invalid' };
  if (image.orientation !== 1) return { ...located, unusable: 'orientation_unknown' };
  const readerRegion: EvidenceRegion = {
    id: `${recordId}:reader`,
    imageId,
    pageIndex,
    coordinateSpace: 'normalized',
    boundingBox: check.box,
    originalText: meta.extracted_text ?? undefined,
    origin: 'reader',
  };
  return { ...located, recordRegions: [readerRegion], unusable: null };
}

export interface OcrEvidenceInput {
  recordId: string;
  imageId: string;
  pageIndex: number;
  /** The extracted text of each field, as written. */
  fields: Partial<Record<EvidenceField, string>>;
  tokens: readonly OcrToken[];
  frame: OcrFrame;
  /** Normalized box of the entry in the OCR frame (fractions of frame.width/height), used only to choose among runs. */
  anchor?: BoundingBox;
  demo: boolean;
}

/** Displayed-frame geometry of one OCR token, or null when its box is invalid in the frame (skipped, not repaired). */
function displayedTokenBox(token: OcrToken, frame: OcrFrame): BoundingBox | null {
  try {
    return rawToDisplayedBox(normalizeBoundingBox(token.pixelBox, frame.width, frame.height), frame.orientation);
  } catch {
    return null;
  }
}

/** Normalized, displayed outline of a token, or undefined when the provider gave none or any point is unusable. */
function displayedPolygon(token: OcrToken, frame: OcrFrame): NormalizedPoint[] | undefined {
  const pts = token.pixelPolygon;
  if (!pts || pts.length < 3) return undefined;
  const out: NormalizedPoint[] = [];
  for (const [px, py] of pts) {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return undefined;
    const nx = px / frame.width;
    const ny = py / frame.height;
    if (nx < -EDGE_TOLERANCE || ny < -EDGE_TOLERANCE || nx > 1 + EDGE_TOLERANCE || ny > 1 + EDGE_TOLERANCE) return undefined;
    out.push(rawToDisplayedPoint([Math.min(1, Math.max(0, nx)), Math.min(1, Math.max(0, ny))], frame.orientation));
  }
  return out;
}

function regionFromMatch(
  match: TokenMatch,
  id: string,
  input: OcrEvidenceInput,
): EvidenceRegion | null {
  let boundingBox: BoundingBox;
  try {
    boundingBox = rawToDisplayedBox(
      normalizeBoundingBox(match.pixelBox, input.frame.width, input.frame.height),
      input.frame.orientation,
    );
  } catch {
    return null;
  }
  const single = match.tokens.length === 1 ? match.tokens[0]! : null;
  const polygon = single ? displayedPolygon(single, input.frame) : undefined;
  return {
    id,
    imageId: input.imageId,
    pageIndex: input.pageIndex,
    coordinateSpace: 'normalized',
    boundingBox,
    ...(polygon ? { polygon } : {}),
    originalText: match.tokens.map((t) => t.text).join(' '),
    origin: single ? 'ocr' : 'deterministic_match',
  };
}

/**
 * Evidence from OCR tokens (today only the labelled synthetic demonstration page). Each field text is matched
 * exactly (see matchText) among the tokens of `imageId`; token boxes are normalized in the OCR frame and mapped to the
 * displayed frame with the frame's EXIF orientation. Tokens with an invalid box are skipped. A unique match gives
 * one region, an ambiguous one gives candidates only, no match gives a listed field without regions. The record
 * region is the union of the field regions, only when every listed field was located.
 */
export function evidenceFromOcr(input: OcrEvidenceInput): RecordEvidence {
  const base: RecordEvidence = {
    recordId: input.recordId,
    imageId: input.imageId,
    pageIndex: input.pageIndex,
    fields: [],
    recordRegions: [],
    recordCandidates: [],
    unusable: null,
    demo: input.demo,
  };
  if (input.frame.imageId !== input.imageId) return { ...base, unusable: 'other_revision' };

  const tokens = input.tokens.filter((t) => t.imageId === input.imageId && displayedTokenBox(t, input.frame) !== null);
  let anchorPixelBox: BoundingBox | undefined;
  if (input.anchor) {
    try {
      anchorPixelBox = toPixelBox(input.anchor, input.frame.width, input.frame.height);
    } catch {
      anchorPixelBox = undefined;
    }
  }

  const fields: FieldEvidence[] = [];
  for (const field of EVIDENCE_FIELDS) {
    const text = input.fields[field];
    if (typeof text !== 'string') continue;
    const result = matchText(text, tokens, { imageId: input.imageId, anchorPixelBox });
    const evidence: FieldEvidence = { field, regions: [], candidates: [] };
    if (result.kind === 'unique') {
      const region = regionFromMatch(result.match, `${input.recordId}:${field}`, input);
      if (region) evidence.regions.push(region);
    } else if (result.kind === 'ambiguous') {
      result.candidates.forEach((c, i) => {
        const region = regionFromMatch(c, `${input.recordId}:${field}:candidate:${i + 1}`, input);
        if (region) evidence.candidates.push(region);
      });
    }
    fields.push(evidence);
  }

  let recordRegions: EvidenceRegion[] = [];
  if (fields.length > 0 && fields.every((f) => f.regions.length > 0)) {
    recordRegions = [
      {
        id: `${input.recordId}:match`,
        imageId: input.imageId,
        pageIndex: input.pageIndex,
        coordinateSpace: 'normalized',
        boundingBox: unionBoxes(fields.flatMap((f) => f.regions.map((r) => r.boundingBox))),
        origin: 'deterministic_match',
      },
    ];
  }
  return { ...base, fields, recordRegions };
}

/**
 * How precisely evidence can be shown, derived from what exists (never stored by a producer).
 * Manual regions win. For one field: its regions, then its candidates, then the record regions, then the page.
 * For the whole record: `field` only when every listed field has a region, then record regions, then candidates.
 * `page` needs a known image that is still present; otherwise `unavailable`.
 */
export function precisionOf(
  e: RecordEvidence,
  opts: { field?: EvidenceField; manual?: readonly EvidenceRegion[] } = {},
): LocationPrecision {
  if (opts.manual && opts.manual.length > 0) return 'manual';
  const fallback: LocationPrecision = e.imageId !== null && e.unusable !== 'image_missing' ? 'page' : 'unavailable';
  if (opts.field !== undefined) {
    const f = e.fields.find((x) => x.field === opts.field);
    if (f && f.regions.length > 0) return 'field';
    if (f && f.candidates.length > 0) return 'multiple';
    if (e.recordRegions.length > 0) return 'record';
    return fallback;
  }
  if (e.fields.length > 0 && e.fields.every((f) => f.regions.length > 0)) return 'field';
  if (e.recordRegions.length > 0) return 'record';
  if (e.recordCandidates.length > 0 || e.fields.some((f) => f.candidates.length > 0)) return 'multiple';
  return fallback;
}
