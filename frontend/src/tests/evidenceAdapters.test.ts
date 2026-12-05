import { describe, expect, it } from 'vitest';
import type { RecordDraft, RecordMeta } from '../features/assessment/model';
import {
  evidenceFromOcr,
  evidenceFromRecord,
  precisionOf,
  type ImageInfo,
  type OcrEvidenceInput,
} from '../features/evidence-lens/lib/adapters';
import type { BoundingBox, EvidenceRegion, OcrToken, RecordEvidence } from '../features/evidence-lens/model';

function record(meta: Partial<RecordMeta> = {}, over: Partial<RecordDraft> = {}): RecordDraft {
  return {
    temporary_record_id: 'rec1',
    vaccine_id: 'tbe',
    original_vaccine_name: 'Encepur N',
    antigen_components: ['tbe'],
    administration_date: '2018-03-12',
    date_precision: 'exact',
    original_date_text: '12.03.2018',
    dose_annotation: null,
    source_page: 2,
    verification_status: 'needs_review',
    ...over,
    meta: {
      origin: 'extracted',
      extraction_source: 'backend',
      human_confirmed: false,
      image_id: 'img1',
      expiry_date_text: null,
      note: null,
      lot: null,
      confidence: null,
      extracted_text: 'Encepur N · 12.03.2018',
      region: { x: 0.1, y: 0.2, w: 0.5, h: 0.05 },
      section_heading: null,
      unclear: false,
      unclear_reason: null,
      alternatives: [],
      possible_duplicate_of: null,
      ...meta,
    },
  };
}

const IMAGE: ImageInfo = { id: 'img1', page: 2, orientation: 1 };

function expectBox(actual: BoundingBox, expected: BoundingBox) {
  expect(actual.x).toBeCloseTo(expected.x, 10);
  expect(actual.y).toBeCloseTo(expected.y, 10);
  expect(actual.width).toBeCloseTo(expected.width, 10);
  expect(actual.height).toBeCloseTo(expected.height, 10);
}

describe('evidenceFromRecord', () => {
  it('maps the reader crop to one reader region of the record', () => {
    const e = evidenceFromRecord(record(), IMAGE);
    expect(e).toEqual({
      recordId: 'rec1',
      imageId: 'img1',
      pageIndex: 2,
      fields: [],
      recordRegions: [
        {
          id: 'rec1:reader',
          imageId: 'img1',
          pageIndex: 2,
          coordinateSpace: 'normalized',
          boundingBox: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 },
          originalText: 'Encepur N · 12.03.2018',
          origin: 'reader',
        },
      ],
      recordCandidates: [],
      unusable: null,
      demo: false,
    });
    expect(precisionOf(e)).toBe('record');
    expect(precisionOf(e, { field: 'administration_date' })).toBe('record');
  });

  it('clamps a tiny overshoot of the crop and keeps demo records labelled', () => {
    const e = evidenceFromRecord(record({ region: { x: -0.01, y: 0.9, w: 0.5, h: 0.11 }, extraction_source: 'demo', extracted_text: null }), IMAGE);
    expect(e.demo).toBe(true);
    const region = e.recordRegions[0]!;
    expectBox(region.boundingBox, { x: 0, y: 0.9, width: 0.49, height: 0.1 });
    expect(region.originalText).toBeUndefined();
  });

  it('gives manual records no image and no reason', () => {
    for (const r of [record({ origin: 'manual', image_id: null }, { source_page: null }), record({ image_id: null })]) {
      const e = evidenceFromRecord(r, IMAGE);
      expect(e).toMatchObject({ imageId: null, pageIndex: null, recordRegions: [], fields: [], unusable: null });
      expect(precisionOf(e)).toBe('unavailable');
    }
  });

  it('reports image_missing when the image is gone, keeping its id and page', () => {
    const e = evidenceFromRecord(record(), undefined);
    expect(e).toMatchObject({ imageId: 'img1', pageIndex: 2, recordRegions: [], unusable: 'image_missing' });
    expect(precisionOf(e)).toBe('unavailable');
  });

  it('never puts the box on an image under another key', () => {
    const e = evidenceFromRecord(record(), { ...IMAGE, id: 'img2' });
    expect(e).toMatchObject({ imageId: 'img1', recordRegions: [], unusable: 'image_missing' });
  });

  it('reports none_supplied for a missing or all-zero crop', () => {
    for (const region of [null, { x: 0, y: 0, w: 0, h: 0 }]) {
      const e = evidenceFromRecord(record({ region }), IMAGE);
      expect(e).toMatchObject({ imageId: 'img1', pageIndex: 2, recordRegions: [], unusable: 'none_supplied' });
      expect(precisionOf(e)).toBe('page');
    }
  });

  it('reports invalid for a crop that is not finite, not positive or outside the image', () => {
    for (const region of [
      { x: Number.NaN, y: 0, w: 0.2, h: 0.1 },
      { x: 0.1, y: 0.1, w: 0, h: 0.1 },
      { x: 0.1, y: 0.1, w: 0.2, h: -0.1 },
      { x: 0.9, y: 0.1, w: 0.5, h: 0.1 },
      { x: 10, y: 20, w: 300, h: 40 }, // pixels instead of fractions
    ]) {
      const e = evidenceFromRecord(record({ region }), IMAGE);
      expect(e.unusable).toBe('invalid');
      expect(e.recordRegions).toEqual([]);
    }
  });

  it('reports orientation_unknown unless the image orientation is known to be 1', () => {
    for (const orientation of [null, 6, 3] as const) {
      const e = evidenceFromRecord(record(), { ...IMAGE, orientation });
      expect(e.unusable).toBe('orientation_unknown');
      expect(e.recordRegions).toEqual([]);
      expect(precisionOf(e)).toBe('page');
    }
  });

  it('falls back to the image page when the record has none', () => {
    expect(evidenceFromRecord(record({}, { source_page: null }), IMAGE).pageIndex).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------

function tok(id: string, text: string, box: [number, number, number, number], extra: Partial<OcrToken> = {}): OcrToken {
  const [x, y, width, height] = box;
  return { id, imageId: 'img1', pageIndex: 1, text, pixelBox: { x, y, width, height }, ...extra };
}

/** A 1000 x 500 frame with two table rows; the date 12.03.2018 is written twice. */
const ROW_TOKENS: OcrToken[] = [
  tok('a1', 'Encepur', [100, 100, 70, 20], { lineId: 'r1-name' }),
  tok('a2', 'N', [180, 100, 10, 20], { lineId: 'r1-name' }),
  tok('a3', '12.03.2018', [400, 100, 100, 20], { lineId: 'r1-date' }),
  tok('a4', '1/3', [600, 100, 30, 20], { lineId: 'r1-dose' }),
  tok('b1', 'Revaxis', [100, 300, 70, 20], { lineId: 'r2-name' }),
  tok('b2', '12.03.2018', [400, 300, 100, 20], { lineId: 'r2-date' }),
];

function ocrInput(over: Partial<OcrEvidenceInput> = {}): OcrEvidenceInput {
  return {
    recordId: 'rec9',
    imageId: 'img1',
    pageIndex: 1,
    fields: { vaccine_name: 'Encepur N', dose: '1/3' },
    tokens: ROW_TOKENS,
    frame: { imageId: 'img1', width: 1000, height: 500, orientation: 1 },
    demo: true,
    ...over,
  };
}

describe('evidenceFromOcr', () => {
  it('locates every field and the record when all matches are unique', () => {
    const e = evidenceFromOcr(ocrInput());
    expect(e.unusable).toBeNull();
    expect(e.demo).toBe(true);
    expect(e.fields.map((f) => f.field)).toEqual(['vaccine_name', 'dose']);
    const [name, dose] = e.fields;
    expect(name!.regions).toHaveLength(1);
    expect(name!.regions[0]).toMatchObject({
      id: 'rec9:vaccine_name',
      imageId: 'img1',
      pageIndex: 1,
      coordinateSpace: 'normalized',
      originalText: 'Encepur N',
      origin: 'deterministic_match',
    });
    expectBox(name!.regions[0]!.boundingBox, { x: 0.1, y: 0.2, width: 0.09, height: 0.04 });
    expect(dose!.regions[0]).toMatchObject({ origin: 'ocr', originalText: '1/3' });
    expect(e.recordRegions).toHaveLength(1);
    expect(e.recordRegions[0]!.origin).toBe('deterministic_match');
    expectBox(e.recordRegions[0]!.boundingBox, { x: 0.1, y: 0.2, width: 0.53, height: 0.04 });
    expect(precisionOf(e)).toBe('field');
    expect(precisionOf(e, { field: 'dose' })).toBe('field');
  });

  it('gives candidates for a date written twice, and no record region', () => {
    const e = evidenceFromOcr(ocrInput({ fields: { vaccine_name: 'Encepur N', administration_date: '12.03.2018' } }));
    const date = e.fields.find((f) => f.field === 'administration_date')!;
    expect(date.regions).toEqual([]);
    expect(date.candidates).toHaveLength(2);
    expect(date.candidates.map((c) => c.id)).toEqual(['rec9:administration_date:candidate:1', 'rec9:administration_date:candidate:2']);
    expectBox(date.candidates[0]!.boundingBox, { x: 0.4, y: 0.2, width: 0.1, height: 0.04 });
    expectBox(date.candidates[1]!.boundingBox, { x: 0.4, y: 0.6, width: 0.1, height: 0.04 });
    expect(e.recordRegions).toEqual([]);
    expect(precisionOf(e)).toBe('multiple');
    expect(precisionOf(e, { field: 'administration_date' })).toBe('multiple');
    expect(precisionOf(e, { field: 'vaccine_name' })).toBe('field');
  });

  it('uses an anchor (normalized in the OCR frame) to pick the one candidate inside the entry', () => {
    const anchor = { x: 0.05, y: 0.55, width: 0.9, height: 0.1 }; // second row
    const e = evidenceFromOcr(ocrInput({ fields: { administration_date: '12.03.2018' }, anchor }));
    const date = e.fields[0]!;
    expect(date.candidates).toEqual([]);
    expectBox(date.regions[0]!.boundingBox, { x: 0.4, y: 0.6, width: 0.1, height: 0.04 });
  });

  it('lists a field that was not found, without regions', () => {
    const e = evidenceFromOcr(ocrInput({ fields: { vaccine_name: 'Encepur N', dose: '2/3' } }));
    const dose = e.fields.find((f) => f.field === 'dose')!;
    expect(dose).toEqual({ field: 'dose', regions: [], candidates: [] });
    expect(e.recordRegions).toEqual([]);
    expect(precisionOf(e)).toBe('page');
    expect(precisionOf(e, { field: 'dose' })).toBe('page');
    expect(precisionOf(e, { field: 'vaccine_name' })).toBe('field');
  });

  it('skips invalid token boxes instead of repairing them', () => {
    const outside = tok('x1', '12.03.2018', [1200, 100, 100, 20]); // beyond the 1000 px frame
    const nan = tok('x2', '12.03.2018', [Number.NaN, 300, 100, 20]);
    const tokens = [outside, nan, tok('ok', '12.03.2018', [400, 100, 100, 20])];
    const e = evidenceFromOcr(ocrInput({ tokens, fields: { administration_date: '12.03.2018' } }));
    expect(e.fields[0]!.regions).toHaveLength(1);
    expect(e.fields[0]!.candidates).toEqual([]);
  });

  it('ignores tokens of another image', () => {
    const tokens = [...ROW_TOKENS.slice(0, 4), tok('z', '12.03.2018', [400, 300, 100, 20], { imageId: 'img2' })];
    const e = evidenceFromOcr(ocrInput({ tokens, fields: { administration_date: '12.03.2018' } }));
    expect(e.fields[0]!.regions).toHaveLength(1);
  });

  it('maps boxes and polygons through EXIF orientation 6', () => {
    // Raw OCR frame 500 x 1000; displayed after a 90 degree clockwise rotation.
    const polygon: [number, number][] = [
      [50, 100],
      [150, 100],
      [150, 120],
      [50, 120],
    ];
    const token = tok('p', 'Ticovac', [50, 100, 100, 20], { pixelPolygon: polygon });
    const e = evidenceFromOcr(
      ocrInput({ tokens: [token], fields: { vaccine_name: 'Ticovac' }, frame: { imageId: 'img1', width: 500, height: 1000, orientation: 6 } }),
    );
    const region = e.fields[0]!.regions[0]!;
    expect(region.origin).toBe('ocr');
    expectBox(region.boundingBox, { x: 0.88, y: 0.1, width: 0.02, height: 0.2 });
    const expected = [
      [0.9, 0.1],
      [0.9, 0.3],
      [0.88, 0.3],
      [0.88, 0.1],
    ];
    expect(region.polygon).toHaveLength(4);
    region.polygon!.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(expected[i]![0]!, 10);
      expect(y).toBeCloseTo(expected[i]![1]!, 10);
    });
    expectBox(e.recordRegions[0]!.boundingBox, region.boundingBox);
  });

  it('drops a polygon with an unusable point but keeps the box', () => {
    const token = tok('p', 'Ticovac', [50, 100, 100, 20], { pixelPolygon: [[50, 100], [150, Number.NaN], [150, 120]] });
    const e = evidenceFromOcr(ocrInput({ tokens: [token], fields: { vaccine_name: 'Ticovac' } }));
    expect(e.fields[0]!.regions[0]!.polygon).toBeUndefined();
  });

  it('refuses tokens from another image revision (other_revision)', () => {
    const e = evidenceFromOcr(ocrInput({ frame: { imageId: 'img1-cropped', width: 1000, height: 500, orientation: 1 } }));
    expect(e).toMatchObject({ imageId: 'img1', pageIndex: 1, recordRegions: [], recordCandidates: [], unusable: 'other_revision' });
    expect(e.fields.every((f) => f.regions.length === 0 && f.candidates.length === 0)).toBe(true);
    expect(precisionOf(e)).toBe('page');
  });
});

// ---------------------------------------------------------------------------------------------------------------

describe('precisionOf', () => {
  const region = (id: string): EvidenceRegion => ({
    id,
    imageId: 'img1',
    pageIndex: 1,
    coordinateSpace: 'normalized',
    boundingBox: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
    origin: 'ocr',
  });
  const base: RecordEvidence = {
    recordId: 'r',
    imageId: 'img1',
    pageIndex: 1,
    fields: [],
    recordRegions: [],
    recordCandidates: [],
    unusable: null,
    demo: false,
  };
  const withFields: RecordEvidence = {
    ...base,
    fields: [
      { field: 'vaccine_name', regions: [region('n')], candidates: [] },
      { field: 'administration_date', regions: [], candidates: [region('c1'), region('c2')] },
      { field: 'dose', regions: [], candidates: [] },
    ],
  };

  it.each<[string, RecordEvidence, Parameters<typeof precisionOf>[1], string]>([
    ['manual regions win', withFields, { manual: [region('m')] }, 'manual'],
    ['manual regions win for a field', withFields, { field: 'dose', manual: [region('m')] }, 'manual'],
    ['an empty manual list does not count', base, { manual: [] }, 'page'],
    ['field with a region', withFields, { field: 'vaccine_name' }, 'field'],
    ['field with candidates', withFields, { field: 'administration_date' }, 'multiple'],
    ['field without anything, no record region', withFields, { field: 'dose' }, 'page'],
    ['field without anything, record region', { ...withFields, recordRegions: [region('r')] }, { field: 'dose' }, 'record'],
    ['unlisted field, record region', { ...base, recordRegions: [region('r')] }, { field: 'allergy' }, 'record'],
    ['unlisted field, image gone', { ...base, unusable: 'image_missing' }, { field: 'allergy' }, 'unavailable'],
    ['record: not every field located, candidates', withFields, {}, 'multiple'],
    ['record: every field located', { ...base, fields: [withFields.fields[0]!] }, {}, 'field'],
    ['record: record region beats candidates', { ...withFields, recordRegions: [region('r')] }, {}, 'record'],
    ['record: record candidates', { ...base, recordCandidates: [region('rc')] }, {}, 'multiple'],
    ['record: only the page', { ...base, unusable: 'none_supplied' }, {}, 'page'],
    ['record: no image', { ...base, imageId: null, pageIndex: null }, {}, 'unavailable'],
    ['record: image gone', { ...base, unusable: 'image_missing' }, {}, 'unavailable'],
  ])('%s', (_name, evidence, opts, expected) => {
    expect(precisionOf(evidence, opts)).toBe(expected);
  });
});
