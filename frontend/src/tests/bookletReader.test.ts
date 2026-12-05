import { afterEach, describe, expect, it, vi } from 'vitest';
import recorded from '../features/booklet/recordings/booklet.success.json';
import {
  DEMO_SCENARIOS,
  backendBookletReader,
  bookletBirthDate,
  createDemoBookletReader,
  entryToRecord,
  isSingleRead,
  markPossibleDuplicates,
  SINGLE_READ_REASON,
  type BookletPage,
  type DemoScenarioId,
} from '../lib/api/bookletReader';
import { ServiceUnavailableError } from '../lib/api/client';
import type { BookletEntry } from '../lib/api/booklet';

function page(n: number): BookletPage {
  return { image_id: `img${n}`, page: n, file: new File([new Uint8Array([n])], `p${n}.png`, { type: 'image/png' }), name: `p${n}.png` };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('entryToRecord (contract BookletEntry -> record draft)', () => {
  const [clear, unclear] = recorded.entries as BookletEntry[];

  it('keeps an ISO date as exact, the raw text, the expiry apart and the reader confidence as supplied', () => {
    const r = entryToRecord(clear!, { image_id: 'img1', page: 1 });
    expect(r.vaccine_id).toBe('tbe');
    expect(r.administration_date).toBe('2018-03-12');
    expect(r.date_precision).toBe('exact');
    expect(r.original_date_text).toBe('12.3.18');
    expect(r.meta.expiry_date_text).toBe('09.2019');
    expect(r.administration_date).not.toBe(r.meta.expiry_date_text);
    expect(r.meta.confidence).toBe(0.93);
    expect(r.meta.region).toEqual({ x: 0.53, y: 0.18, w: 0.37, h: 0.09 });
    expect(r.meta.section_heading).toBe('Frühsommer-Meningoenzephalitis (FSME)');
    expect(r.verification_status).toBe('needs_review');
    expect(r.meta.human_confirmed).toBe(false);
    expect(r.meta.origin).toBe('extracted');
    expect(r.meta.extraction_source).toBe('backend');
    expect(r.source_page).toBe(1);
  });

  it('does not guess an unclear handwritten date: no date, raw text and alternatives kept, review needed', () => {
    const r = entryToRecord(unclear!, { image_id: 'img1', page: 1 });
    expect(r.administration_date).toBeNull();
    expect(r.date_precision).toBe('unknown');
    expect(r.original_date_text).toBe('4/1.19');
    expect(r.meta.alternatives).toEqual(['2019-01-04', '2019-11-04']);
    expect(r.meta.unclear).toBe(true);
    expect(r.verification_status).toBe('needs_review');
  });

  it('marks an entry with nothing readable as unreadable and a half-read one as information missing', () => {
    const blank: BookletEntry = {
      id: 'x', vaccine: null, section_heading: '', date: null, date_raw: '', product: null, lot: null,
      expiry_raw: null, confidence: 0.1, unclear: true, unclear_reason: null, alternatives: [],
    };
    expect(entryToRecord(blank, { image_id: 'i', page: 2 }).verification_status).toBe('unreadable');
    expect(entryToRecord({ ...blank, vaccine: 'tbe' }, { image_id: 'i', page: 2 }).verification_status).toBe('information_missing');
  });

  it('v0.5: counts_for (the reader decided from the product) wins over the table, and the note is kept verbatim', () => {
    const [entry] = recorded.entries as BookletEntry[];
    const moved = entryToRecord(
      { ...entry!, vaccine: 'influenza', counts_for: 'covid19', note: 'In der Grippe-Tabelle eingetragen' },
      { image_id: 'i', page: 1 },
    );
    expect(moved.vaccine_id).toBe('covid19');
    expect(moved.meta.note).toBe('In der Grippe-Tabelle eingetragen');
    expect(moved.meta.section_heading).toBe(entry!.section_heading); // shown, never used to classify
    expect(moved.verification_status).toBe('needs_review');
    expect(entryToRecord({ ...entry!, counts_for: 'other' }, { image_id: 'i', page: 1 }).vaccine_id).toBe('other');
    expect(entryToRecord({ ...entry!, counts_for: null, note: null }, { image_id: 'i', page: 1 }).meta.note).toBeNull();
  });
});

describe('single read (v0.5 reads below 2): display rule only, conservative', () => {
  it('isSingleRead: true only for a number below 2; missing reads behave as before', () => {
    expect(isSingleRead({ reads: 1 })).toBe(true);
    expect(isSingleRead({ reads: 0 })).toBe(true);
    expect(isSingleRead({ reads: 2 })).toBe(false);
    expect(isSingleRead({})).toBe(false);
    expect(isSingleRead({ reads: null })).toBe(false);
  });

  it('every record from a once-read page is unclear, never verified, with the reason key (reader reasons kept)', async () => {
    const entries = recorded.entries as BookletEntry[];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const name = ((init?.body as FormData).get('image') as File).name;
        return json({ ...recorded, reads: name === 'p1.png' ? 1 : 2 });
      }),
    );
    const result = await backendBookletReader.read([page(1), page(2)], 'de', new AbortController().signal);
    expect(result.single_read_pages).toEqual([1]);
    const first = result.records.filter((r) => r.source_page === 1);
    const second = result.records.filter((r) => r.source_page === 2);
    expect(first).toHaveLength(entries.length);
    for (const [i, r] of first.entries()) {
      expect(r.meta.unclear).toBe(true);
      expect(r.verification_status).not.toBe('verified');
      expect(r.meta.unclear_reason).toBe(entries[i]!.unclear_reason ?? SINGLE_READ_REASON);
    }
    // A page read twice is mapped exactly as before.
    expect(second.map((r) => r.meta.unclear)).toEqual(entries.map((e) => e.unclear));
  });

  it('without reads in the answer nothing changes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(recorded)));
    const result = await backendBookletReader.read([page(1)], 'de', new AbortController().signal);
    expect(result.single_read_pages).toEqual([]);
    expect(result.records.map((r) => r.meta.unclear)).toEqual((recorded.entries as BookletEntry[]).map((e) => e.unclear));
    expect(result.records.some((r) => r.meta.unclear_reason === SINGLE_READ_REASON)).toBe(false);
  });
});

describe('bookletBirthDate (v0.5 person)', () => {
  it('prefills an exact date, keeps a partial one at its precision, and gives nothing when pages disagree', () => {
    expect(bookletBirthDate([{ birth_date: '1971-03-14', birth_date_raw: '14.3.71', canton: null }])).toEqual({
      value: '1971-03-14',
      precision: 'exact',
      original_text: '14.3.71',
    });
    expect(bookletBirthDate([{ birth_date: null, birth_date_raw: '1971', canton: null }])).toEqual({
      value: '1971',
      precision: 'year',
      original_text: '1971',
    });
    expect(
      bookletBirthDate([
        { birth_date: '1971-03-14', birth_date_raw: null, canton: null },
        { birth_date: '1971-03-14', birth_date_raw: null, canton: 'ZH' },
      ])?.value,
    ).toBe('1971-03-14');
    expect(
      bookletBirthDate([
        { birth_date: '1971-03-14', birth_date_raw: null, canton: null },
        { birth_date: '1917-03-14', birth_date_raw: null, canton: null },
      ]),
    ).toBeNull();
    expect(bookletBirthDate([])).toBeNull();
    expect(bookletBirthDate([{ birth_date: null, birth_date_raw: 'unleserlich', canton: null }])).toBeNull();
  });

  it('the backend reader returns the person birth date for the unconfirmed prefill', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...recorded, person: { birth_date: '1971-03-14', birth_date_raw: '14.03.1971', canton: null } })));
    const result = await backendBookletReader.read([page(1)], 'de', new AbortController().signal);
    expect(result.birth_date).toEqual({ value: '1971-03-14', precision: 'exact', original_text: '14.03.1971' });
  });
});

describe('backendBookletReader', () => {
  it('reads every page with one request each and maps the entries', async () => {
    const fetchFn = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json(recorded));
    vi.stubGlobal('fetch', fetchFn);
    const result = await backendBookletReader.read([page(1), page(2)], 'de', new AbortController().signal);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0]![0]).toBe('/api/booklet/read');
    expect(result.source).toBe('backend');
    expect(result.records).toHaveLength(4);
    expect(result.records.map((r) => r.source_page)).toEqual([1, 1, 2, 2]);
    expect(result.records[2]!.meta.image_id).toBe('img2');
    expect(result.failed_pages).toEqual([]);
  });

  it('throws ServiceUnavailableError when the reader is not there, instead of returning anything', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ detail: 'x' }, 503)));
    await expect(backendBookletReader.read([page(1)], 'de', new AbortController().signal)).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(backendBookletReader.read([page(1)], 'de', new AbortController().signal)).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
  });

  it('reports pages that failed while keeping the ones that were read', async () => {
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        call += 1;
        return call === 1 ? json(recorded) : json({ error: { code: 'invalid_image', message: 'bad', field: 'image' } }, 422);
      }),
    );
    const result = await backendBookletReader.read([page(1), page(2)], 'fr', new AbortController().signal);
    expect(result.records).toHaveLength(2);
    expect(result.failed_pages).toEqual([{ image_id: 'img2', page: 2, reason: 'rejected' }]);
  });

  it('stops when aborted', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(recorded)));
    const controller = new AbortController();
    controller.abort();
    await expect(backendBookletReader.read([page(1)], 'de', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('demo reader (synthetic scenarios A-G)', () => {
  const read = (id: DemoScenarioId, pages: BookletPage[] = []) =>
    createDemoBookletReader(id).read(pages, 'de', new AbortController().signal);

  it('offers the seven scenarios, all labelled as demo and never verified', async () => {
    expect(DEMO_SCENARIOS.map((s) => s.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    for (const { id } of DEMO_SCENARIOS) {
      const result = await read(id);
      expect(result.source).toBe('demo');
      expect(result.scenario).toBe(id);
      for (const r of result.records) {
        expect(r.meta.extraction_source).toBe('demo');
        expect(r.meta.origin).toBe('extracted');
        expect(r.meta.human_confirmed).toBe(false);
        expect(r.meta.confidence).toBeNull();
        expect(r.verification_status).not.toBe('verified');
      }
    }
  });

  it('A keeps each historical combination as written, with its own components', async () => {
    const { records, birth_date } = await read('A');
    expect(records.map((r) => r.original_vaccine_name)).toEqual(['DiTePer + Polio', 'DiTePer + Polio', 'dT', 'Boostrix']);
    expect(records[0]!.antigen_components).toEqual(['diphtheria', 'tetanus', 'pertussis', 'polio']);
    expect(records[2]!.antigen_components).toEqual(['diphtheria', 'tetanus']);
    expect(new Set(records.map((r) => r.antigen_components.join('+'))).size).toBe(3);
    expect(records[3]!.meta.expiry_date_text).toBe('06.2011');
    expect(records[3]!.administration_date).toBe('2009-11-11');
    expect(birth_date).toEqual({ value: '1971-02-02', precision: 'exact', original_text: '02.02.1971' });
  });

  it('B keeps "1977" year-only and records one zoster dose without inventing a second', async () => {
    const { records } = await read('B');
    const tetanus = records.find((r) => r.original_vaccine_name === 'Tetanus')!;
    expect(tetanus.administration_date).toBe('1977');
    expect(tetanus.date_precision).toBe('year');
    expect(tetanus.original_date_text).toBe('1977');
    const zoster = records.filter((r) => r.vaccine_id === 'herpes_zoster');
    expect(zoster).toHaveLength(1);
    expect(zoster[0]!.administration_date).toBe('2026-10-15');
    expect(zoster[0]!.dose_annotation).toBe('1. Dosis');
  });

  it('C keeps the uncertain allergy note verbatim as a note, not as an answer', async () => {
    const { notes } = await read('C');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ text: 'Penicillin?', kind: 'allergy', extraction_source: 'demo' });
  });

  it('D has exactly the two documented TBE doses', async () => {
    const { records } = await read('D');
    expect(records.map((r) => [r.original_vaccine_name, r.administration_date])).toEqual([
      ['Encepur', '2020-04-02'],
      ['Encepur', '2020-05-04'],
    ]);
  });

  it('E keeps French text, combination antigens and the dose annotation "1/2"', async () => {
    const { records, notes } = await read('E');
    expect(records.find((r) => r.original_vaccine_name === 'Infanrix hexa')!.antigen_components).toHaveLength(6);
    expect(records.find((r) => r.dose_annotation === '1/2')).toBeDefined();
    expect(records.some((r) => r.meta.section_heading === 'Diphtérie / Tétanos / Coqueluche')).toBe(true);
    expect(notes[0]!.text).toBe('Carnet recopié depuis l’ancien carnet');
    // Brands are not separate categories: Infanrix hexa and Boostrix share one category.
    const categories = new Set(records.map((r) => r.vaccine_id));
    expect(categories.size).toBeLessThan(records.length);
  });

  it('F keeps the COVID-19 identity on an Influenza page and asks for review', async () => {
    const { records } = await read('F');
    const covid = records.find((r) => r.vaccine_id === 'covid19')!;
    expect(covid.meta.section_heading).toBe('Influenza');
    expect(covid.meta.unclear).toBe(true);
    expect(covid.verification_status).toBe('needs_review');
  });

  it('G flags the repeated page as possible duplicates and removes nothing', async () => {
    const { records } = await read('G', [page(1), page(2)]);
    expect(records).toHaveLength(6);
    const page1 = records.filter((r) => r.source_page === 1);
    const page2 = records.filter((r) => r.source_page === 2);
    expect(page1.every((r) => r.meta.possible_duplicate_of === null)).toBe(true);
    expect(page2.map((r) => r.meta.possible_duplicate_of)).toEqual(page1.map((r) => r.temporary_record_id));
    expect(page2[0]!.meta.image_id).toBe('img2');
  });
});

describe('markPossibleDuplicates', () => {
  it('matches one to one, so real repeats on the earlier page stay distinct, and keeps existing flags', async () => {
    const { records } = await createDemoBookletReader('D').read([], 'de', new AbortController().signal);
    const copy = records.map((r) => ({ ...r, temporary_record_id: `${r.temporary_record_id}-copy`, source_page: 2, meta: { ...r.meta } }));
    const marked = markPossibleDuplicates([...records, ...copy], new Map([[2, 1]]));
    expect(marked.slice(2).map((r) => r.meta.possible_duplicate_of)).toEqual(records.map((r) => r.temporary_record_id));
    expect(marked.slice(0, 2).every((r) => r.meta.possible_duplicate_of === null)).toBe(true);
    expect(markPossibleDuplicates(marked, new Map([[2, 1]]))).toEqual(marked);
  });
});
