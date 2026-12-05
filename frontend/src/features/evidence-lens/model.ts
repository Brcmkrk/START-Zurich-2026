/**
 * Evidence lens: where in the original booklet image an extracted fact was read. Frontend model only; the adapters in
 * `lib/` build it from what the backend actually supplies (today: one model-estimated row box per entry, contract
 * `crop`) and, in labelled demonstration fixtures, from synthetic OCR tokens.
 *
 * Rules that every producer of these types follows:
 * - A region is never invented. It is a box the reader supplied, an existing OCR token (or the union of tokens that
 *   matched unambiguously), or a box the pharmacist drew. Anything else is "location unavailable".
 * - OCR confidence, location precision and pharmacist verification are three separate things.
 * - All coordinates are fractions (0..1) of the image as it is displayed (EXIF orientation applied), unless a type
 *   says otherwise.
 */

/** x, y = top-left corner; width, height > 0. Normalized (0..1) unless the name of the value says pixels. */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A point as fractions of the displayed image. */
export type NormalizedPoint = readonly [x: number, y: number];

/**
 * Who supplied a region.
 * - `reader`: the booklet reader returned it with the entry (contract `crop`). The current reader is a vision model
 *   that estimates a row box; it is not an OCR token box and nobody has checked it.
 * - `ocr`: an OCR word or line box.
 * - `deterministic_match`: the union of OCR token boxes that matched the extracted text unambiguously.
 * - `manual`: drawn by the pharmacist ("Marked by pharmacist").
 */
export const EVIDENCE_ORIGINS = ['reader', 'ocr', 'deterministic_match', 'manual'] as const;
export type EvidenceOrigin = (typeof EVIDENCE_ORIGINS)[number];

export interface EvidenceRegion {
  id: string;
  /** Key in the booklet image store. */
  imageId: string;
  /** 1-based page in upload order (the same number the records show). */
  pageIndex: number;
  coordinateSpace: 'normalized';
  boundingBox: BoundingBox;
  /** Optional outline inside the bounding box, when the source supplied one (normalized points). */
  polygon?: readonly NormalizedPoint[];
  /** The text the source read in this region, verbatim. Never translated. */
  originalText?: string;
  origin: EvidenceOrigin;
}

export const EVIDENCE_FIELDS = [
  'vaccine_name',
  'administration_date',
  'dose',
  'antigen',
  'allergy',
  'medical_note',
] as const;
export type EvidenceField = (typeof EVIDENCE_FIELDS)[number];

export interface FieldEvidence {
  field: EvidenceField;
  /** Regions that show this field. Empty when no location is known. */
  regions: EvidenceRegion[];
  /** Several equally good places (e.g. the same date written twice): shown for review, never picked automatically. */
  candidates: EvidenceRegion[];
}

/**
 * How precisely the evidence of a record (or field) can be shown. Derived, never stored by a producer:
 * `field` exact field region; `record` only the row; `page` only the page; `multiple` several possible places;
 * `unavailable` nothing usable; `manual` the pharmacist marked it.
 */
export const LOCATION_PRECISIONS = ['field', 'record', 'page', 'multiple', 'unavailable', 'manual'] as const;
export type LocationPrecision = (typeof LOCATION_PRECISIONS)[number];

/** Why a supplied region could not be used. Shown to the pharmacist; never replaced by a guessed box. */
export const UNUSABLE_REASONS = [
  /** No region was supplied (contract `crop` missing or all zeros). */
  'none_supplied',
  /** Not finite, zero or negative size, or substantially outside the image. */
  'invalid',
  /** The image has an EXIF rotation and the source did not say which pixel frame its box refers to. */
  'orientation_unknown',
  /** The box refers to another image revision and no transformation was supplied. */
  'other_revision',
  /** The source image is not in memory any more (removed, replaced or cleared). */
  'image_missing',
] as const;
export type UnusableReason = (typeof UNUSABLE_REASONS)[number];

export interface RecordEvidence {
  /** temporary_record_id of the record. */
  recordId: string;
  /** The image the record was read from, or null (manual records). */
  imageId: string | null;
  pageIndex: number | null;
  fields: FieldEvidence[];
  /** Regions of the whole entry (row). */
  recordRegions: EvidenceRegion[];
  /** Possible places of the whole entry when the match was ambiguous. */
  recordCandidates: EvidenceRegion[];
  /** Why a supplied region was dropped, if one was. */
  unusable: UnusableReason | null;
  /** true for labelled synthetic demonstration fixtures. Real reader output is never replaced by these. */
  demo: boolean;
}

/** An OCR word or line as a provider returns it, in pixels of the image the OCR ran on. */
export interface OcrToken {
  id: string;
  imageId: string;
  pageIndex: number;
  text: string;
  /** Pixels in the OCR input image. */
  pixelBox: BoundingBox;
  /** Pixel outline, when the provider returns one (e.g. a rotated quadrilateral). */
  pixelPolygon?: readonly (readonly [number, number])[];
  /** Tokens on the same printed or written line share a line id, when the provider groups them. */
  lineId?: string;
}

/** The pixel frame an OCR result refers to, so boxes can be mapped back to the displayed image. */
export interface OcrFrame {
  imageId: string;
  /** Size of the image the OCR ran on, in pixels. */
  width: number;
  height: number;
  /**
   * EXIF orientation (1..8) of the pixels the OCR saw, relative to the displayed image. 1 = same frame. Unknown is
   * not allowed: a frame without it cannot be used for highlights.
   */
  orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
}

/** Per-field review state in the lens. Separate from the record's verification_status and from OCR confidence. */
export const FIELD_REVIEW_STATES = ['unreviewed', 'confirmed', 'corrected', 'unreadable', 'unknown'] as const;
export type FieldReviewState = (typeof FIELD_REVIEW_STATES)[number];

/** Overlay tone. Describes the evidence, never medical eligibility; always paired with text and an icon. */
export type OverlayTone = 'selected' | 'confirmed' | 'unclear' | 'safety' | 'neutral';

export interface OverlayRegion {
  region: EvidenceRegion;
  tone: OverlayTone;
  /** Accessible label, e.g. "Administration date, region estimated by the reader". */
  label: string;
  /** Candidates are drawn dashed. */
  candidate?: boolean;
  /**
   * A coarse region (a page half, not a row): drawn as an outline with a light tint over the rest of the image, so it
   * reads as "somewhere in here" rather than as a box around the entry.
   */
  dimOutside?: boolean;
}
