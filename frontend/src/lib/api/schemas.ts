import { z } from 'zod';
import { VACCINE_IDS } from '../../types/api';
import type { ApiErrorBody, BookletRead, Decision } from '../../types/api';
import { MalformedResponseError } from './client';

/**
 * Runtime validation of what the engine sends back (contract v0.5, contracts/openapi.yaml on task/contract-main).
 * A response that does not match is rejected as a whole (MalformedResponseError): nothing half-read is shown.
 * Unknown keys are dropped, so only fields named here reach the UI.
 *
 * Fields marked "requested on #56" are not in contract v0.5. They are optional, so the UI lights them up when the
 * engine starts sending them and shows "not supplied" until then. Nothing here checks medical meaning: verdict values
 * stay plain strings (a new value shows as "not mapped" instead of breaking the whole answer).
 */

const optionalNullableString = z.string().nullable().optional();

export const LANGS = ['de', 'fr', 'en'] as const;
const langSchema = z.enum(LANGS);

/** The engine's status enum (VaccineDecision.status), copied from the contract. */
export const STATUS_VALUES = [
  'due_now',
  'booster_due',
  'catch_up',
  'up_to_date',
  'due_later',
  'not_recommended',
  'info_missing',
  'doctor_needed',
  'on_request',
] as const;

export const citationSchema = z.object({
  doc_id: z.string().min(1),
  title: z.string(),
  version: z.string(),
  page: z.number().int().nullable(),
  section: optionalNullableString,
  quote: z.string(),
  /** The engine sends '' for table rows without a link; the adapter turns that into "no link". */
  url: z.string().optional(),
  // Requested on #56 (per document via /api/meta, per T01 row in the citation):
  publisher: optionalNullableString,
  source_type: optionalNullableString,
  language: optionalNullableString,
  date: optionalNullableString,
  row_key: optionalNullableString,
  verification_status: optionalNullableString,
  source_date: optionalNullableString,
  // Contract Citation.quote_local: the same passage in the French edition of the plan (French answers only).
  quote_local: z.string().optional(),
  page_local: z.number().int().nullable().optional(),
  doc_local: z
    .object({
      doc_id: z.string().min(1),
      title: z.string(),
      version: z.string(),
      publisher: z.string().optional(),
      url: z.string().optional(),
    })
    .optional(),
});

export const verdictSchema = z.object({
  value: z.string().min(1),
  rule_id: z.string().min(1),
  reason: z.string(),
  citations: z.array(citationSchema),
});

export const calculationStepSchema = z.object({
  step: z.string(),
  value: z.string(),
  rule_id: optionalNullableString,
  // Requested on #56:
  citations: z.array(citationSchema).optional(),
  date_precision: optionalNullableString,
});

export const conflictSchema = z.object({
  winner: citationSchema,
  loser: citationSchema,
  precedence_rule: z.string(),
});

export const vaccineDecisionSchema = z.object({
  vaccine: z.enum(VACCINE_IDS),
  label: z.string().optional(),
  status: z.enum(STATUS_VALUES),
  // The status line with its clause and the code of that clause (status chip words and colour).
  status_text: optionalNullableString,
  status_note: optionalNullableString,
  recommended: verdictSchema,
  pharmacy: verdictSchema,
  coverage: z.object({
    today: verdictSchema.optional(),
    from_2027_01_01: verdictSchema.optional(),
  }),
  next_due: optionalNullableString,
  next_if_given_today: optionalNullableString,
  calculation: z.array(calculationStepSchema),
  conflicts: z.array(conflictSchema).optional(),
  // Requested on #56 (a window instead of one date, and an explicit overdue flag; never computed here):
  next_due_earliest: optionalNullableString,
  next_due_latest: optionalNullableString,
  overdue: z.boolean().nullable().optional(),
});

export const questionSchema = z.object({
  field: z.string().min(1),
  text: z.string(),
  options: z.array(z.object({ value: z.unknown(), label: z.string() })).optional(),
  changes: z.array(z.string()).optional(),
  input: z.string().nullable().optional(),
});

export const decisionSchema = z.object({
  decision_id: z.string().min(1),
  today: z.string().min(1),
  language: langSchema,
  rules_version: z.string(),
  headline: z.string().optional(),
  question: questionSchema.nullable().optional(),
  vaccines: z.array(vaccineDecisionSchema),
  coadministration: verdictSchema.nullable().optional(),
  disclaimer: z.string().optional(),
  // Requested on #56:
  dataset_date: optionalNullableString,
});

/** A Decision as validated here, including the optional fields requested on #56. */
export type ValidatedDecision = z.infer<typeof decisionSchema>;
export type ValidatedCitation = z.infer<typeof citationSchema>;
export type ValidatedVaccineDecision = z.infer<typeof vaccineDecisionSchema>;
export type ValidatedCalculationStep = z.infer<typeof calculationStepSchema>;

/** Fields requested on #56 that the contract types (src/types/api.ts) do not have yet. */
export type CitationExtras = Pick<
  ValidatedCitation,
  'publisher' | 'source_type' | 'language' | 'date' | 'row_key' | 'verification_status' | 'source_date'
>;

/** Validates an /api/decide answer (or a recorded one). Throws MalformedResponseError on any mismatch. */
export function parseDecision(json: unknown): Decision {
  const parsed = decisionSchema.safeParse(json);
  if (!parsed.success) throw new MalformedResponseError();
  return parsed.data as Decision;
}

// ---------------------------------------------------------------------------------------------------------------
// /api/meta

/**
 * A source as /api/meta lists it. The contract types meta.sources as Citation, but the engine sends
 * { doc_id, title, publisher, version, url } with no page and no quote, so only doc_id is required here.
 */
export const metaSourceSchema = z.object({
  doc_id: z.string().min(1),
  title: optionalNullableString,
  publisher: optionalNullableString,
  version: optionalNullableString,
  page: z.number().int().nullable().optional(),
  section: optionalNullableString,
  quote: optionalNullableString,
  url: optionalNullableString,
  source_type: optionalNullableString,
  language: optionalNullableString,
  date: optionalNullableString,
});
export type MetaSource = z.infer<typeof metaSourceSchema>;

export const metaSchema = z.object({
  today: z.string().optional(),
  cantons: z.array(z.record(z.unknown())).optional(),
  vaccines: z.array(z.record(z.unknown())).optional(),
  conditions: z.array(z.record(z.unknown())).optional(),
  languages: z.array(z.string()).optional(),
  sources: z.array(metaSourceSchema).optional(),
  rules_version: z.string().optional(),
  dataset_date: optionalNullableString,
  source_check: z
    .object({
      status: z.enum(['ok', 'partial', 'changed', 'unchecked']),
      extractor: optionalNullableString,
      checked: z.number().int(),
      unchecked: z.number().int(),
      changed: z.array(z.unknown()),
    })
    .optional(),
});
export type ValidatedMeta = z.infer<typeof metaSchema>;

export function parseMeta(json: unknown): ValidatedMeta {
  const parsed = metaSchema.safeParse(json);
  if (!parsed.success) throw new MalformedResponseError();
  return parsed.data;
}

// ---------------------------------------------------------------------------------------------------------------
// Error body and booklet reader

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    field: z.string().nullable().optional(),
  }),
});

export function parseApiErrorBody(json: unknown): ApiErrorBody | null {
  const parsed = apiErrorBodySchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

const bookletEntrySchema = z.object({
  id: z.string(),
  vaccine: z.string().nullable(),
  section_heading: z.string(),
  date: z.string().nullable(),
  date_raw: z.string(),
  product: z.string().nullable(),
  lot: z.string().nullable(),
  expiry_raw: z.string().nullable(),
  confidence: z.number(),
  unclear: z.boolean(),
  unclear_reason: z.string().nullable(),
  alternatives: z.array(z.string()),
  counts_for: optionalNullableString,
  note: optionalNullableString,
  crop: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
  photo_half: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable().optional(),
  row_outline: z.array(z.tuple([z.number(), z.number()])).length(4).optional(),
});

export const bookletReadSchema = z.object({
  booklet_id: z.string(),
  entries: z.array(bookletEntrySchema),
  person: z
    .object({ birth_date: z.string().nullable(), birth_date_raw: z.string().nullable(), canton: z.string().nullable() })
    .nullable()
    .optional(),
  reads: z.number().int().optional(),
});

export function parseBookletRead(json: unknown): BookletRead {
  const parsed = bookletReadSchema.safeParse(json);
  if (!parsed.success) throw new MalformedResponseError();
  return parsed.data;
}
