import { metaSourceSchema, type MetaSource } from '../../lib/api/schemas';
import type { SourceCatalogue, SourceCatalogueEntry, SourceType } from '../results/types';

/**
 * The reference sources of the case, as the STEP 3 specification (section 8) lists them: identity and metadata only,
 * no content. Merged at runtime with the sources /api/meta reports (mergeCatalogue).
 *
 * `urls` start with the official pages the engine's own source registry names (backend/navigator/sources.py on
 * task/2-engine, also returned by /api/meta). They are the allowlist for links: a link from the engine is shown only
 * if it is https and its host appears here or in /api/meta (isApprovedSourceUrl). T01 has no link of its own.
 */

function entry(
  source_id: string,
  title: string,
  publisher: string,
  version: string | null,
  dates: { publication_date?: string; effective_date?: string },
  source_type: SourceType,
  pages: number | null,
  urls: string[],
  original_language = 'de',
): SourceCatalogueEntry {
  return {
    source_id,
    title,
    publisher,
    version,
    publication_date: dates.publication_date ?? null,
    effective_date: dates.effective_date ?? null,
    source_type,
    original_language,
    purposeKey: `sourceCatalogue.purpose.${source_id}`,
    pages,
    urls,
  };
}

export const SOURCE_CATALOGUE: SourceCatalogue = {
  D01: entry(
    'D01',
    'Schweizerischer Impfplan 2026',
    'BAG / EKIF',
    'Stand Februar 2026',
    {},
    'official_recommendation',
    50,
    ['https://www.bag.admin.ch/de/schweizerischer-impfplan'],
  ),
  D02: entry(
    'D02',
    'Referenzdokument Prophylaktische Impfungen (KLV Art. 12a)',
    'BAG',
    'Version vom 1. Januar 2027',
    { effective_date: '2027-01-01' },
    'legal_reference',
    21,
    ['https://www.bag.admin.ch/de/prophylaktische-impfungen'],
  ),
  D03: entry(
    'D03',
    'Kommentar zu den Änderungen der KLV vom 9. Juni 2026 per 1. Juli 2026 und 1. Januar 2027 (AS 2026 336)',
    'BAG',
    'Änderung vom 9. Juni 2026',
    { publication_date: '2026-06-24' },
    'commentary',
    7,
    ['https://www.bag.admin.ch/de/prophylaktische-impfungen'],
  ),
  D04: entry(
    'D04',
    'Erlaubte Impfungen in der Apotheke nach Kantonen',
    'pharmaSuisse',
    'Stand 11. November 2026',
    {},
    'industry_overview',
    1,
    ['https://pharmasuisse.org'],
  ),
  D05: entry(
    'D05',
    'Empfehlungen zur Impfung und Immunisierung gegen das Respiratorische Synzytial-Virus (RSV), Update 2026',
    'BAG / EKIF',
    null,
    { publication_date: '2026-09-29' },
    'bulletin',
    null,
    ['https://www.bag.admin.ch/de/bag-bulletin-2026-1-36'],
  ),
  // The workbook's text is English (every T01 quote the engine sends is), its sources are cantonal law texts.
  T01: entry(
    'T01',
    'Cantonal table: vaccinations allowed in pharmacies',
    'START Global, based on cantonal law and pharmaSuisse',
    'Stand 02.12.2026',
    {},
    'dataset',
    null,
    [],
    'en',
  ),
};

/** Catalogue ids in display order. */
export const SOURCE_IDS = ['D01', 'D02', 'D03', 'D04', 'D05', 'T01'] as const;

/** Only absolute https URLs with a host; anything else (relative, javascript:, '', '<runtime>') is not a link. */
export function httpsUrl(value: string | null | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname ? url : null;
  } catch {
    return null;
  }
}

/** The hosts a link may point to: every host named by a catalogue (or /api/meta) url. */
export function approvedHosts(catalogue: SourceCatalogue): Set<string> {
  const hosts = new Set<string>();
  for (const e of Object.values(catalogue)) {
    for (const u of e.urls) {
      const url = httpsUrl(u);
      if (url) hosts.add(url.hostname.toLowerCase());
    }
  }
  return hosts;
}

/** true = https, and the host appears in a catalogue or /api/meta url. Never true for other schemes. */
export function isApprovedSourceUrl(url: string | null | undefined, catalogue: SourceCatalogue): boolean {
  const parsed = httpsUrl(url);
  if (!parsed) return false;
  return approvedHosts(catalogue).has(parsed.hostname.toLowerCase());
}

/**
 * The static catalogue plus what /api/meta reports. The engine's publisher wins when it sends one; otherwise the
 * specification's metadata stays, the engine fills what the catalogue leaves open (version, language) and adds its
 * https links. A source the engine names that
 * the catalogue does not know is added with the engine's own metadata. Invalid entries are ignored.
 */
export function mergeCatalogue(
  meta: { sources?: readonly unknown[] | null | undefined } | null | undefined,
  base: SourceCatalogue = SOURCE_CATALOGUE,
): SourceCatalogue {
  const out: SourceCatalogue = {};
  for (const [id, e] of Object.entries(base)) out[id] = { ...e, urls: [...e.urls] };
  for (const raw of meta?.sources ?? []) {
    const parsed = metaSourceSchema.safeParse(raw);
    if (!parsed.success) continue;
    const s: MetaSource = parsed.data;
    const url = httpsUrl(s.url)?.toString() ?? null;
    const known = out[s.doc_id];
    if (known) {
      out[s.doc_id] = {
        ...known,
        publisher: s.publisher ?? known.publisher ?? null,
        version: known.version ?? s.version ?? null,
        original_language: known.original_language ?? s.language ?? null,
        urls: url && !known.urls.includes(url) ? [...known.urls, url] : known.urls,
      };
    } else {
      out[s.doc_id] = {
        source_id: s.doc_id,
        title: s.title ?? s.doc_id,
        publisher: s.publisher ?? null,
        version: s.version ?? null,
        publication_date: s.date ?? null,
        effective_date: null,
        source_type: null,
        original_language: s.language ?? null,
        purposeKey: null,
        pages: null,
        urls: url ? [url] : [],
      };
    }
  }
  return out;
}
