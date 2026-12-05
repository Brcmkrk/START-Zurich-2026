import type { TFunction } from 'i18next';
import { formatPartialDate } from '../../lib/datePrecision';
import type { BookletNote, RecordDraft, RecordReading } from '../assessment/model';
import { unionBoxes } from './lib/geometry';
import type { LensSelection, LensTarget } from './EvidenceStore';
import type {
  BoundingBox,
  EvidenceField,
  EvidenceRegion,
  LocationPrecision,
  OverlayRegion,
  OverlayTone,
  RecordEvidence,
} from './model';

/** The fields of a vaccination entry the lens shows, in screen order. */
export const RECORD_FIELDS: readonly EvidenceField[] = ['vaccine_name', 'administration_date', 'dose', 'antigen'];

/** Fields whose value feeds the assessment: a change makes the last result stale (the form compares all values). */
export const CORE_FIELDS: readonly EvidenceField[] = ['vaccine_name', 'administration_date'];

/** Id under which a booklet note's evidence and marks are kept in the lens. */
export const noteKey = (note: Pick<BookletNote, 'id'>) => `note:${note.id}`;

type Values = Pick<
  RecordReading,
  | 'vaccine_id'
  | 'original_vaccine_name'
  | 'antigen_components'
  | 'administration_date'
  | 'date_precision'
  | 'original_date_text'
  | 'dose_annotation'
>;

function text(s: string | null | undefined): string | null {
  const v = (s ?? '').trim();
  return v ? v : null;
}

/** The value of a field as the pharmacist sees it now (catalogue names translated, booklet text verbatim). */
export function fieldValue(v: Values, field: EvidenceField, t: TFunction, lang: string): string | null {
  switch (field) {
    case 'vaccine_name': {
      const name = text(v.original_vaccine_name);
      const category = v.vaccine_id ? t(`catalogue.${v.vaccine_id}`) : null;
      if (name && category) return `${name} (${category})`;
      return name ?? category;
    }
    case 'administration_date':
      return v.administration_date
        ? formatPartialDate(v.administration_date, v.date_precision, lang) || v.administration_date
        : text(v.original_date_text);
    case 'dose':
      return text(v.dose_annotation);
    case 'antigen':
      return v.antigen_components.length > 0 ? v.antigen_components.map((a) => t(`antigen.${a}`)).join(', ') : null;
    default:
      return null;
  }
}

/** What the reader originally read for a field, verbatim (no translation, no formatting). */
export function originalText(reading: RecordReading, field: EvidenceField, t: TFunction): string | null {
  switch (field) {
    case 'vaccine_name':
      return text(reading.original_vaccine_name);
    case 'administration_date':
      return text(reading.original_date_text) ?? reading.administration_date;
    case 'dose':
      return text(reading.dose_annotation);
    case 'antigen':
      return reading.antigen_components.length > 0 ? reading.antigen_components.map((a) => t(`antigen.${a}`)).join(', ') : null;
    default:
      return null;
  }
}

/** true when the pharmacist changed a field after the reader returned it. */
export function isCorrected(r: RecordDraft, field: EvidenceField): boolean {
  const reading = r.meta.reading;
  if (!reading) return false;
  switch (field) {
    case 'vaccine_name':
      return text(r.original_vaccine_name) !== text(reading.original_vaccine_name) || r.vaccine_id !== reading.vaccine_id;
    case 'administration_date':
      return (
        r.administration_date !== reading.administration_date ||
        r.date_precision !== reading.date_precision ||
        text(r.original_date_text) !== text(reading.original_date_text)
      );
    case 'dose':
      return text(r.dose_annotation) !== text(reading.dose_annotation);
    case 'antigen':
      return [...r.antigen_components].sort().join() !== [...reading.antigen_components].sort().join();
    default:
      return false;
  }
}

/** Regions of one target of an entry: a pharmacist's mark replaces supplied regions; candidates stay separate. */
export function regionsOf(
  evidence: RecordEvidence,
  target: LensTarget,
  manual: EvidenceRegion | null,
): { regions: EvidenceRegion[]; candidates: EvidenceRegion[] } {
  if (manual) return { regions: [manual], candidates: [] };
  if (target === 'record') return { regions: evidence.recordRegions, candidates: evidence.recordCandidates };
  const f = evidence.fields.find((x) => x.field === target);
  return { regions: f?.regions ?? [], candidates: f?.candidates ?? [] };
}

/** How precisely a target can be shown, with the pharmacist's mark taking precedence. */
export function precisionFor(
  evidence: RecordEvidence,
  target: LensTarget,
  manual: EvidenceRegion | null,
  recordManual: EvidenceRegion | null,
): LocationPrecision {
  if (manual) return 'manual';
  if (target !== 'record') {
    const f = evidence.fields.find((x) => x.field === target);
    if (f && f.regions.length > 0) return 'field';
    if (f && f.candidates.length > 0) return 'multiple';
  }
  if (recordManual) return 'manual';
  if (evidence.recordRegions.length > 0) return 'record';
  if (evidence.recordCandidates.length > 0) return 'multiple';
  if (evidence.imageId && evidence.unusable !== 'image_missing') return 'page';
  return 'unavailable';
}

export interface OverlayInput {
  id: string;
  label: string;
  evidence: RecordEvidence;
  /** Tone when not selected (derived from the entry's verification state, never from eligibility). */
  restingTone: OverlayTone;
  /** Tone when selected; default 'selected'. */
  selectedTone?: OverlayTone;
  manual: (target: LensTarget) => EvidenceRegion | null;
}

/**
 * The regions to draw on one page: the selected entry (its selected field in front) always, the others only with
 * "show all regions". Candidates are dashed. Returns the box to focus on (a selected region, or the area around
 * the candidates so that all of them are visible; that union is only a view, never shown as evidence).
 */
export function buildOverlays(
  inputs: readonly OverlayInput[],
  selection: LensSelection | null,
  showAll: boolean,
  imageId: string | null,
  labels: { field: (f: EvidenceField) => string; origin: (r: EvidenceRegion) => string; candidate: string },
): { overlays: OverlayRegion[]; focus: BoundingBox | null; focusImageId: string | null } {
  const overlays: OverlayRegion[] = [];
  let focus: BoundingBox | null = null;
  let focusImageId: string | null = null;
  const onPage = (r: EvidenceRegion) => imageId !== null && r.imageId === imageId;

  for (const input of inputs) {
    const selected = selection?.recordId === input.id;
    if (!selected && !showAll) continue;
    const tone: OverlayTone = selected ? (input.selectedTone ?? 'selected') : input.restingTone;
    const record = regionsOf(input.evidence, 'record', input.manual('record'));
    const field = selected && selection?.field ? selection.field : null;
    const fieldSet = field ? regionsOf(input.evidence, field, input.manual(field)) : null;
    const fieldHasRegions = fieldSet !== null && (fieldSet.regions.length > 0 || fieldSet.candidates.length > 0);

    const push = (r: EvidenceRegion, t: OverlayTone, name: string, candidate = false) => {
      if (!onPage(r)) return;
      overlays.push({
        region: r,
        tone: t,
        label: candidate ? `${name}: ${labels.candidate}` : `${name}: ${labels.origin(r)}`,
        candidate,
      });
    };

    // With a located field selected, the entry's row stays visible but neutral, and the field is in front.
    for (const r of record.regions) push(r, fieldHasRegions ? 'neutral' : tone, input.label);
    for (const r of record.candidates) push(r, 'unclear', input.label, true);
    if (fieldSet && field) {
      for (const r of fieldSet.regions) push(r, tone, `${input.label}, ${labels.field(field)}`);
      for (const r of fieldSet.candidates) push(r, 'unclear', `${input.label}, ${labels.field(field)}`, true);
    }

    if (selected) {
      const primary = fieldSet && fieldSet.regions.length > 0 ? fieldSet.regions : record.regions;
      const spread = fieldSet && fieldSet.candidates.length > 0 ? fieldSet.candidates : record.candidates;
      const pick = primary.length > 0 ? primary : spread;
      if (pick.length > 0) {
        focusImageId = pick[0]!.imageId;
        const same = pick.filter((r) => r.imageId === focusImageId);
        focus = unionBoxes(same.map((r) => r.boundingBox));
      } else {
        focusImageId = input.evidence.imageId;
      }
    }
  }
  return { overlays, focus, focusImageId };
}

/** Resting overlay tone of an entry, from its verification state only. */
export function restingTone(r: RecordDraft): OverlayTone {
  if (r.verification_status === 'verified') return 'confirmed';
  if (r.verification_status === 'excluded') return 'neutral';
  return 'unclear';
}
