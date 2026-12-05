import { contractToCatalogue } from '../../features/assessment/catalogue';
import type { BookletNote, DatePrecision, RecordDraft, VerificationStatus } from '../../features/assessment/model';
import { SCENARIOS, type DemoScenarioId } from '../../features/booklet/fixtures/scenarios';
import type { ApiLang } from '../../types/api';
import { isIsoDate } from '../date';
import { parsePartialDate, type ParsedPartialDate } from '../datePrecision';
import { newId } from '../ids';
import { readBooklet, type BookletEntry } from './booklet';
import { ServiceUnavailableError } from './client';

/**
 * Booklet readers behind one interface: the real one (contract POST /api/booklet/read, one call per page) and a
 * demonstration one over synthetic fixtures. The UI chooses the demo reader only after an explicit pharmacist
 * action; a failed real read is reported as failed and never replaced by demo data here.
 *
 * Every extracted record starts unverified (needs_review, or unreadable / information_missing): only the
 * pharmacist turns it into verified history.
 */

export type { DemoScenarioId } from '../../features/booklet/fixtures/scenarios';

export interface BookletPage {
  image_id: string;
  /** 1-based position in upload order. */
  page: number;
  file: Blob;
  name: string;
}

export interface BookletExtraction {
  source: 'backend' | 'demo';
  records: RecordDraft[];
  notes: BookletNote[];
  birth_date: { value: string; precision: DatePrecision; original_text: string } | null;
  failed_pages: { image_id: string; page: number; reason: 'unavailable' | 'rejected' }[];
  scenario?: DemoScenarioId;
}

export interface BookletReaderAdapter {
  kind: 'backend' | 'demo';
  read(pages: BookletPage[], language: ApiLang, signal: AbortSignal): Promise<BookletExtraction>;
}

export const DEMO_SCENARIOS: readonly { id: DemoScenarioId; title_key: string }[] = (
  Object.keys(SCENARIOS) as DemoScenarioId[]
).map((id) => ({ id, title_key: SCENARIOS[id].title_key }));

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function nonEmpty(s: string | null | undefined): string | null {
  return s && s.trim() ? s : null;
}

/**
 * Status of a freshly extracted record. needs_review when there is something to review for both the vaccine and
 * the date (a value, a raw text or alternatives); unreadable when there is nothing for either;
 * information_missing when one of the two is missing entirely.
 */
function extractedStatus(hasVaccine: boolean, hasDate: boolean): VerificationStatus {
  if (!hasVaccine && !hasDate) return 'unreadable';
  if (hasVaccine && hasDate) return 'needs_review';
  return 'information_missing';
}

/** Maps one contract BookletEntry to a record draft. Exported for tests. */
export function entryToRecord(entry: BookletEntry, page: Pick<BookletPage, 'image_id' | 'page'>): RecordDraft {
  const { vaccine_id, antigen_components } = contractToCatalogue(entry.vaccine);
  const rawDate = nonEmpty(entry.date_raw);
  let date: ParsedPartialDate;
  if (entry.date && isIsoDate(entry.date)) {
    date = { precision: 'exact', value: entry.date, original_text: rawDate ?? entry.date, valid: true };
  } else {
    date = parsePartialDate(rawDate ?? '');
    if (!date.valid) date = { precision: 'unknown', value: null, original_text: rawDate ?? '', valid: false };
  }
  const product = nonEmpty(entry.product);
  const hasVaccine = vaccine_id !== null || product !== null;
  const hasDate = date.value !== null || rawDate !== null || entry.alternatives.length > 0;
  const extractedText = [product, rawDate].filter(Boolean).join(' · ');
  const confidence = typeof entry.confidence === 'number' && Number.isFinite(entry.confidence) ? entry.confidence : null;

  return {
    temporary_record_id: newId('rec'),
    vaccine_id,
    original_vaccine_name: product,
    antigen_components,
    administration_date: date.value,
    date_precision: date.precision,
    original_date_text: rawDate,
    dose_annotation: null,
    source_page: page.page,
    verification_status: extractedStatus(hasVaccine, hasDate),
    meta: {
      origin: 'extracted',
      extraction_source: 'backend',
      human_confirmed: false,
      image_id: page.image_id,
      expiry_date_text: nonEmpty(entry.expiry_raw),
      note: null,
      lot: nonEmpty(entry.lot),
      confidence,
      extracted_text: extractedText || null,
      region: entry.crop ? { ...entry.crop } : null,
      section_heading: nonEmpty(entry.section_heading),
      unclear: entry.unclear,
      unclear_reason: nonEmpty(entry.unclear_reason),
      alternatives: [...entry.alternatives],
      possible_duplicate_of: null,
    },
  };
}

function asFile(page: BookletPage): File {
  if (typeof File !== 'undefined' && page.file instanceof File) return page.file;
  return new File([page.file], page.name, { type: page.file.type });
}

/** The real reader: POST /api/booklet/read once per page, in page order. */
export const backendBookletReader: BookletReaderAdapter = {
  kind: 'backend',
  async read(pages, language, signal) {
    const records: RecordDraft[] = [];
    const failed: BookletExtraction['failed_pages'] = [];
    let anyRead = false;
    for (const page of pages) {
      if (signal.aborted) throw abortError();
      try {
        const result = await readBooklet(asFile(page), language, signal);
        anyRead = true;
        records.push(...result.entries.map((e) => entryToRecord(e, page)));
      } catch (err) {
        if (isAbort(err) || signal.aborted) throw isAbort(err) ? err : abortError();
        failed.push({
          image_id: page.image_id,
          page: page.page,
          reason: err instanceof ServiceUnavailableError ? 'unavailable' : 'rejected',
        });
      }
    }
    // Nothing could be read because the reader is not there: say so, do not return an empty "success".
    if (!anyRead && pages.length > 0 && failed.every((f) => f.reason === 'unavailable')) {
      throw new ServiceUnavailableError();
    }
    return { source: 'backend', records, notes: [], birth_date: null, failed_pages: failed };
  },
};

/**
 * The demonstration reader for one synthetic scenario. Records refer to uploaded pages by position when there are
 * any (page n -> the n-th uploaded image), otherwise they have no image.
 */
export function createDemoBookletReader(scenario: DemoScenarioId): BookletReaderAdapter {
  const fixture = SCENARIOS[scenario];
  return {
    kind: 'demo',
    async read(pages, language, signal) {
      if (signal.aborted) throw abortError();
      const imageFor = (page: number) => pages.find((p) => p.page === page)?.image_id ?? null;
      const records: RecordDraft[] = fixture.records.map((f) => {
        const text = f.date_text ?? '';
        const parsed = parsePartialDate(text);
        const date = parsed.valid ? parsed : { precision: 'unknown' as const, value: null };
        const hasVaccine = f.vaccine_id !== null || nonEmpty(f.original_vaccine_name) !== null;
        const hasDate = date.value !== null || nonEmpty(f.date_text) !== null;
        return {
          temporary_record_id: newId('rec'),
          vaccine_id: f.vaccine_id,
          original_vaccine_name: f.original_vaccine_name,
          antigen_components: [...f.antigen_components],
          administration_date: date.value,
          date_precision: date.precision,
          original_date_text: nonEmpty(f.date_text),
          dose_annotation: f.dose_annotation ?? null,
          source_page: f.source_page,
          verification_status: f.status ?? extractedStatus(hasVaccine, hasDate),
          meta: {
            origin: 'extracted',
            extraction_source: 'demo',
            human_confirmed: false,
            image_id: imageFor(f.source_page),
            expiry_date_text: f.expiry_text ?? null,
            note: f.note ?? null,
            lot: f.lot ?? null,
            confidence: null,
            extracted_text: [f.original_vaccine_name, f.date_text].filter(Boolean).join(' · ') || null,
            region: null,
            section_heading: f.section_heading ?? null,
            unclear: f.unclear ?? false,
            unclear_reason: f.unclear_reason?.[language] ?? null,
            alternatives: [],
            possible_duplicate_of: null,
          },
        };
      });
      const notes: BookletNote[] = fixture.notes.map((n) => ({
        id: newId('note'),
        text: n.text,
        source_page: n.source_page,
        kind: n.kind,
        extraction_source: 'demo',
      }));
      let birth_date: BookletExtraction['birth_date'] = null;
      if (fixture.birth_date_text) {
        const parsed = parsePartialDate(fixture.birth_date_text);
        if (parsed.valid && parsed.value !== null) {
          birth_date = { value: parsed.value, precision: parsed.precision, original_text: fixture.birth_date_text };
        }
      }
      const duplicates = new Map<number, number>(fixture.duplicate_pages ?? []);
      return {
        source: 'demo',
        records: duplicates.size > 0 ? markPossibleDuplicates(records, duplicates) : records,
        notes,
        birth_date,
        failed_pages: [],
        scenario,
      };
    },
  };
}

function recordKey(r: RecordDraft): string {
  const norm = (s: string | null) => (s ?? '').trim().toLowerCase();
  return [norm(r.original_vaccine_name), norm(r.original_date_text), r.vaccine_id ?? '', r.administration_date ?? ''].join('|');
}

/**
 * Flags records on a page whose image is identical to an earlier page (`duplicatePages`: page -> earlier page).
 * Each record is matched one-to-one with an equal record (same text as written, same vaccine, same date) on the
 * earlier page, so real repeated vaccinations on one page stay distinct. Nothing is removed; already flagged
 * records keep their flag. Returns new record objects.
 */
export function markPossibleDuplicates(records: RecordDraft[], duplicatePages: Map<number, number>): RecordDraft[] {
  const used = new Set<string>(
    records.map((r) => r.meta.possible_duplicate_of).filter((id): id is string => id !== null),
  );
  return records.map((r) => {
    if (r.meta.possible_duplicate_of !== null || r.source_page === null) return r;
    const earlierPage = duplicatePages.get(r.source_page);
    if (earlierPage === undefined) return r;
    const key = recordKey(r);
    const match = records.find(
      (q) => q.source_page === earlierPage && !used.has(q.temporary_record_id) && recordKey(q) === key,
    );
    if (!match) return r;
    used.add(match.temporary_record_id);
    return { ...r, meta: { ...r.meta, possible_duplicate_of: match.temporary_record_id } };
  });
}
