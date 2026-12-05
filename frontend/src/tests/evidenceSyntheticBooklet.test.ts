import { describe, expect, it } from 'vitest';
import { CATALOGUE_IDS, PARTIAL_DATE_PATTERN, type RecordDraft } from '../features/assessment/model';
import { evidenceFromOcr, evidenceFromRecord, precisionOf } from '../features/evidence-lens/lib/adapters';
import { unionBoxes } from '../features/evidence-lens/lib/geometry';
import { matchText } from '../features/evidence-lens/lib/matching';
import {
  SYNTHETIC_ALLERGY_NOTE,
  SYNTHETIC_FRAME,
  SYNTHETIC_LAYOUT,
  SYNTHETIC_PAGE,
  SYNTHETIC_SCENARIOS,
  buildSyntheticBookletSvg,
  syntheticTokens,
  type SyntheticScenario,
} from '../features/evidence-lens/fixtures/syntheticBooklet';

const IMAGE_ID = 'synthetic-img';
const tokens = syntheticTokens(IMAGE_ID, 1);
const scenario = (situation: SyntheticScenario['situation']) => SYNTHETIC_SCENARIOS.find((s) => s.situation === situation)!;

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function draft(s: SyntheticScenario): RecordDraft {
  return {
    temporary_record_id: s.id,
    vaccine_id: s.vaccine_id,
    original_vaccine_name: s.original_vaccine_name,
    antigen_components: s.antigen_components,
    administration_date: s.iso_date,
    date_precision: s.iso_date ? 'exact' : 'month',
    original_date_text: s.date_text,
    dose_annotation: s.dose_annotation,
    source_page: s.source_page,
    verification_status: 'needs_review',
    meta: {
      origin: 'extracted',
      extraction_source: 'demo',
      human_confirmed: false,
      image_id: IMAGE_ID,
      expiry_date_text: null,
      note: null,
      lot: s.lot,
      confidence: null,
      extracted_text: `${s.original_vaccine_name} · ${s.date_text}`,
      region: s.crop,
      section_heading: s.section_heading,
      unclear: false,
      unclear_reason: null,
      alternatives: [],
      possible_duplicate_of: null,
    },
  };
}

describe('synthetic booklet page', () => {
  it('has one token per word, each inside the page', () => {
    const words = SYNTHETIC_LAYOUT.reduce((n, item) => n + item.text.split(' ').length, 0);
    expect(tokens).toHaveLength(words);
    expect(new Set(tokens.map((t) => t.id)).size).toBe(tokens.length);
    for (const t of tokens) {
      const b = t.pixelBox;
      expect(b.width).toBeGreaterThan(0);
      expect(b.height).toBeGreaterThan(0);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(SYNTHETIC_PAGE.width);
      expect(b.y + b.height).toBeLessThanOrEqual(SYNTHETIC_PAGE.height);
      expect(t.imageId).toBe(IMAGE_ID);
      expect(t.pageIndex).toBe(1);
      expect(t.text).not.toMatch(/\s/);
    }
  });

  it('gives every token box the drawn width (characters x 0.6 x font size) and the font box height', () => {
    for (const item of SYNTHETIC_LAYOUT) {
      const own = tokens.filter((t) => t.lineId === item.id);
      expect(own.map((t) => t.text).join(' ')).toBe(item.text);
      for (const t of own) {
        expect(t.pixelBox.width).toBeCloseTo(Array.from(t.text).length * 0.6 * item.fontSize, 3);
        expect(t.pixelBox.height).toBeCloseTo(1.05 * item.fontSize, 3);
        expect(t.pixelBox.y).toBeCloseTo(item.baseline - 0.8 * item.fontSize, 3);
      }
    }
  });

  it('draws each token text with the matching textLength at the token position', () => {
    const svg = buildSyntheticBookletSvg();
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain(`width="${SYNTHETIC_PAGE.width}" height="${SYNTHETIC_PAGE.height}"`);
    expect(svg).toContain('SYNTHETIC DEMO');
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    const drawn = Array.from(doc.getElementsByTagName('text')).filter((el) => el.hasAttribute('textLength'));
    expect(drawn).toHaveLength(tokens.length);
    for (const t of tokens) {
      const el = drawn.find(
        (d) => d.textContent === t.text && Math.abs(Number(d.getAttribute('x')) - t.pixelBox.x) < 1e-6 &&
          Math.abs(Number(d.getAttribute('y')) - 0.8 * Number(d.getAttribute('font-size')) - t.pixelBox.y) < 1e-6,
      );
      expect(el, t.id).toBeDefined();
      expect(Number(el!.getAttribute('textLength'))).toBeCloseTo(t.pixelBox.width, 6);
      expect(el!.getAttribute('lengthAdjust')).toBe('spacingAndGlyphs');
      expect(el!.getAttribute('font-family')).toMatch(/monospace/);
      expect(svg).toContain(`textLength="${t.pixelBox.width}" lengthAdjust="spacingAndGlyphs">${escapeXml(t.text)}</text>`);
    }
  });

  it('does not make the watermark a token', () => {
    expect(tokens.some((t) => /synthetic|demo/i.test(t.text))).toBe(false);
  });

  it('has an orientation-1 frame of the page size', () => {
    expect(SYNTHETIC_FRAME(IMAGE_ID)).toEqual({ imageId: IMAGE_ID, width: 1600, height: 1100, orientation: 1 });
  });
});

describe('synthetic scenarios', () => {
  it('cover the six situations with labelled, well-formed values', () => {
    expect(SYNTHETIC_SCENARIOS.map((s) => s.situation).sort()).toEqual(['field', 'manual', 'missing', 'multiple', 'page', 'record']);
    for (const s of SYNTHETIC_SCENARIOS) {
      expect(s.label_key).toBe(`evidenceLens.demo.${s.situation}`);
      if (s.vaccine_id !== null) expect(CATALOGUE_IDS).toContain(s.vaccine_id);
      if (s.iso_date !== null) expect(s.iso_date).toMatch(PARTIAL_DATE_PATTERN.exact);
      expect(s.fields.vaccine_name).toBe(s.original_vaccine_name);
      expect(s.fields.administration_date).toBe(s.date_text);
      // Every scenario stands in a row that is really on the page.
      const rowText = SYNTHETIC_LAYOUT.filter((i) => i.row === s.row_id).map((i) => i.text);
      expect(rowText).toContain(s.original_vaccine_name);
      expect(rowText).toContain(s.date_text);
    }
  });

  it('record: the crop is exactly the union of the row tokens', () => {
    const s = scenario('record');
    const rowItems = new Set(SYNTHETIC_LAYOUT.filter((i) => i.row === s.row_id).map((i) => i.id));
    const union = unionBoxes(tokens.filter((t) => rowItems.has(t.lineId!)).map((t) => t.pixelBox));
    expect(s.crop).not.toBeNull();
    expect(s.crop!.x * SYNTHETIC_PAGE.width).toBeCloseTo(union.x, 9);
    expect(s.crop!.y * SYNTHETIC_PAGE.height).toBeCloseTo(union.y, 9);
    expect(s.crop!.w * SYNTHETIC_PAGE.width).toBeCloseTo(union.width, 9);
    expect(s.crop!.h * SYNTHETIC_PAGE.height).toBeCloseTo(union.height, 9);
    const e = evidenceFromRecord(draft(s), { id: IMAGE_ID, page: 1, orientation: 1 });
    expect(e.unusable).toBeNull();
    expect(e.recordRegions[0]!.origin).toBe('reader');
    expect(precisionOf(e)).toBe('record');
  });

  it('multiple: the date really matches twice and stays ambiguous without an anchor', () => {
    const s = scenario('multiple');
    const result = matchText(s.date_text, tokens, { imageId: IMAGE_ID });
    expect(result.kind).toBe('ambiguous');
    if (result.kind === 'ambiguous') expect(result.candidates).toHaveLength(2);
    const e = evidenceFromOcr({
      recordId: s.id,
      imageId: IMAGE_ID,
      pageIndex: 1,
      fields: s.fields,
      tokens,
      frame: SYNTHETIC_FRAME(IMAGE_ID),
      demo: true,
    });
    expect(precisionOf(e)).toBe('multiple');
    expect(precisionOf(e, { field: 'administration_date' })).toBe('multiple');
    expect(precisionOf(e, { field: 'vaccine_name' })).toBe('field');
  });

  it('field: name, date and dose are all located exactly', () => {
    const s = scenario('field');
    const e = evidenceFromOcr({
      recordId: s.id,
      imageId: IMAGE_ID,
      pageIndex: 1,
      fields: s.fields,
      tokens,
      frame: SYNTHETIC_FRAME(IMAGE_ID),
      demo: true,
    });
    expect(e.fields.map((f) => [f.field, f.regions.length, f.candidates.length])).toEqual([
      ['vaccine_name', 1, 0],
      ['administration_date', 1, 0],
      ['dose', 1, 0],
    ]);
    expect(precisionOf(e)).toBe('field');
    // The located row lies inside the scenario's table row band.
    const row = e.recordRegions[0]!.boundingBox;
    expect(row.y * SYNTHETIC_PAGE.height).toBeGreaterThan(282);
    expect((row.y + row.height) * SYNTHETIC_PAGE.height).toBeLessThan(332);
  });

  it.each(['page', 'missing', 'manual'] as const)('%s: no usable box from the reader', (situation) => {
    const s = scenario(situation);
    const e = evidenceFromRecord(draft(s), { id: IMAGE_ID, page: 1, orientation: 1 });
    expect(e.unusable).toBe('none_supplied');
    expect(precisionOf(e)).toBe('page');
  });

  it('allergy note: a single token, located once', () => {
    const result = matchText(SYNTHETIC_ALLERGY_NOTE.text, tokens, { imageId: IMAGE_ID });
    expect(result.kind).toBe('unique');
    if (result.kind === 'unique') expect(result.match.tokens).toHaveLength(1);
    expect(SYNTHETIC_ALLERGY_NOTE.situation).toBe('field');
  });
});
