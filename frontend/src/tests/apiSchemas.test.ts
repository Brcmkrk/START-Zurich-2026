/**
 * Response validation (contract v0.5): the contract's own examples, the offline replay recording and every recorded
 * engine answer pass; anything not in the contract's shape is rejected as a whole.
 */
import { describe, expect, it } from 'vitest';
import { MalformedResponseError } from '../lib/api/client';
import { parseApiErrorBody, parseBookletRead, parseDecision, parseMeta } from '../lib/api/schemas';
import decideSuccess from './fixtures/contract-v05/decide.success.json';
import askSuccess from './fixtures/contract-v05/ask.success.json';
import bookletSuccess from './fixtures/contract-v05/booklet.success.json';
import errorExample from './fixtures/contract-v05/error.json';
import replayDecision from '../features/replay/recordings/zh-1971-flu-zoster.de.decision.json';
import recordedMeta from '../features/results/fixtures/recorded/meta.json';
import recordedError from '../features/results/fixtures/recorded/date-2027.de.error.json';

const recorded = import.meta.glob<unknown>('../features/results/fixtures/recorded/*.decision.json', {
  eager: true,
  import: 'default',
});

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('parseDecision accepts what the engine sends', () => {
  it('accepts the contract example and drops keys the contract does not have', () => {
    const d = parseDecision(decideSuccess);
    expect(d.decision_id).toBe(decideSuccess.decision_id);
    expect(d.vaccines.map((v) => v.vaccine)).toEqual(['influenza', 'herpes_zoster']);
    expect(d.question?.field).toBe('immunodeficiency');
    expect('_note' in d).toBe(false);
  });

  it('accepts the decision inside the /api/ask example', () => {
    expect(parseDecision(askSuccess.decision).vaccines.length).toBeGreaterThan(0);
  });

  it('accepts the offline replay recording', () => {
    expect(parseDecision(replayDecision).rules_version).toBe('datapack-2026-12-02 / engine 0.1.0');
  });

  it('accepts every recorded STEP 3 engine answer', () => {
    const files = Object.entries(recorded);
    expect(files.length).toBeGreaterThanOrEqual(14);
    for (const [path, json] of files) {
      expect(() => parseDecision(json), path).not.toThrow();
    }
  });

  it('keeps the optional fields requested on #56 when the engine starts sending them', () => {
    const json = clone(decideSuccess) as Record<string, unknown> & { vaccines: Record<string, unknown>[] };
    json.dataset_date = '2026-12-02';
    const v = json.vaccines[0]!;
    Object.assign(v, { next_due_earliest: '2027-10-15', next_due_latest: '2027-12-31', overdue: false });
    const steps = v.calculation as Record<string, unknown>[];
    Object.assign(steps[0]!, { date_precision: 'year', citations: [] });
    const recommended = v.recommended as { citations: Record<string, unknown>[] };
    Object.assign(recommended.citations[0]!, { publisher: 'BAG / EKIF', row_key: 'ZH|influenza', verification_status: 'cantonal_source' });
    const d = parseDecision(json) as unknown as Record<string, unknown> & { vaccines: Record<string, unknown>[] };
    expect(d.dataset_date).toBe('2026-12-02');
    expect(d.vaccines[0]).toMatchObject({ next_due_earliest: '2027-10-15', next_due_latest: '2027-12-31', overdue: false });
  });
});

describe('parseDecision rejects what is not in the contract', () => {
  const broken: [string, (d: Record<string, unknown> & { vaccines: Record<string, unknown>[] }) => void][] = [
    ['no vaccines list', (d) => delete (d as Record<string, unknown>).vaccines],
    ['no decision_id', (d) => delete (d as Record<string, unknown>).decision_id],
    ['an unknown language', (d) => (d.language = 'it')],
    ['an unknown status', (d) => (d.vaccines[0]!.status = 'safe')],
    ['an unknown vaccine id', (d) => (d.vaccines[0]!.vaccine = 'yellow_fever')],
    ['a verdict without rule_id', (d) => delete (d.vaccines[0]!.pharmacy as Record<string, unknown>).rule_id],
    [
      'a citation without its quote',
      (d) => delete ((d.vaccines[0]!.recommended as { citations: Record<string, unknown>[] }).citations[0] as Record<string, unknown>).quote,
    ],
    ['a page that is text', (d) => (((d.vaccines[0]!.recommended as { citations: Record<string, unknown>[] }).citations[0] as Record<string, unknown>).page = 'fifteen')],
  ];
  for (const [name, breakIt] of broken) {
    it(`rejects ${name}`, () => {
      const json = clone(decideSuccess) as Record<string, unknown> & { vaccines: Record<string, unknown>[] };
      breakIt(json);
      expect(() => parseDecision(json)).toThrow(MalformedResponseError);
    });
  }

  it('rejects non-objects', () => {
    for (const value of [null, 'decision', 42, [], {}]) expect(() => parseDecision(value)).toThrow(MalformedResponseError);
  });
});

describe('other response schemas', () => {
  it('accepts /api/meta as the engine sends it (sources without page and quote)', () => {
    const meta = parseMeta(recordedMeta);
    expect(meta.sources?.map((s) => s.doc_id)).toEqual(['D01', 'D02', 'D03', 'D04', 'D05', 'T01']);
    expect(meta.sources?.[0]).toMatchObject({ publisher: 'BAG / EKIF' });
  });

  it('reads the contract error body and the recorded 422 for today', () => {
    expect(parseApiErrorBody(errorExample)?.error.field).toBe('patient.canton');
    expect(parseApiErrorBody(recordedError)).toEqual({
      error: { code: 'invalid_input', message: expect.any(String), field: 'today' },
    });
    expect(parseApiErrorBody('<html>Bad Gateway</html>')).toBeNull();
  });

  it('accepts the booklet example, with the v0.5 fields optional', () => {
    const read = parseBookletRead(bookletSuccess);
    expect(read.entries.length).toBeGreaterThan(0);
    const withV05 = { ...clone(bookletSuccess), person: { birth_date: null, birth_date_raw: '1961', canton: null }, reads: 2 };
    expect(parseBookletRead(withV05).reads).toBe(2);
    expect(() => parseBookletRead({ booklet_id: 'b', entries: [{ id: 'x' }] })).toThrow(MalformedResponseError);
  });
});
