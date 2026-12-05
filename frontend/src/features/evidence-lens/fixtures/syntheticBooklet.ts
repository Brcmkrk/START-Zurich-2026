import type { AntigenId, CatalogueId, ImageRegion } from '../../assessment/model';
import type { BoundingBox, EvidenceField, OcrFrame, OcrToken } from '../model';

/**
 * SYNTHETIC demonstration page for the evidence lens. Invented content: no real booklet, no real person, no real
 * lot numbers. Vaccine brand names appear only as text written on the page.
 *
 * Every word is drawn as its own SVG <text> in a monospace font at a known x and baseline, with
 * `textLength` + `lengthAdjust="spacingAndGlyphs"`, so the drawn word spans exactly the computed width
 * (characters x 0.6 x font size). Its token box [x, baseline - 0.8 x size, width, 1.05 x size] is therefore the true
 * region of the drawn text by construction, which is what makes these tokens usable as demonstration OCR output.
 * The "SYNTHETIC DEMO" watermark is not a token.
 */

export const SYNTHETIC_PAGE = { width: 1600, height: 1100 } as const;

const CHAR_WIDTH = 0.6;
const ASCENT = 0.8;
const BOX_HEIGHT = 1.05;
const FONT_FAMILY = 'DejaVu Sans Mono, Liberation Mono, Courier New, monospace';

export type SyntheticItemKind = 'heading' | 'section' | 'column' | 'cell' | 'note';

export interface SyntheticTextItem {
  /** Also the line id of the item's tokens. */
  id: string;
  text: string;
  /** Left edge and baseline, in page pixels. */
  x: number;
  baseline: number;
  fontSize: number;
  kind: SyntheticItemKind;
  /** Table row (or note) the item belongs to. */
  row?: string;
}

const DTP_HEADING = 'Diphtherie, Tetanus, Pertussis';
const TBE_HEADING = 'FSME / TBE';
const ALLERGY_HEADING = 'Allergien / Allergies';

const COL = { vaccine: 100, date: 560, dose: 860, lot: 1100 } as const;
const TABLE_LEFT = 90;
const TABLE_RIGHT = 1240;
const ROW_FONT = 26;
const HEADER_FONT = 20;

function columnHeaders(prefix: string, baseline: number): SyntheticTextItem[] {
  return [
    { id: `${prefix}-h-vaccine`, text: 'Impfstoff / Vaccine', x: COL.vaccine, baseline, fontSize: HEADER_FONT, kind: 'column' },
    { id: `${prefix}-h-date`, text: 'Datum / Date', x: COL.date, baseline, fontSize: HEADER_FONT, kind: 'column' },
    { id: `${prefix}-h-dose`, text: 'Dosis / Dose', x: COL.dose, baseline, fontSize: HEADER_FONT, kind: 'column' },
    { id: `${prefix}-h-lot`, text: 'Lot', x: COL.lot, baseline, fontSize: HEADER_FONT, kind: 'column' },
  ];
}

function row(id: string, baseline: number, vaccine: string, date: string, dose: string, lot: string): SyntheticTextItem[] {
  const cell = (col: keyof typeof COL, text: string): SyntheticTextItem => ({
    id: `${id}-${col}`,
    text,
    x: COL[col],
    baseline,
    fontSize: ROW_FONT,
    kind: 'cell',
    row: id,
  });
  return [cell('vaccine', vaccine), cell('date', date), cell('dose', dose), cell('lot', lot)];
}

/** Table bands (header + rows), each row 50 px high around its baseline (baseline - 30 .. baseline + 20). */
const DTP_HEADER_BASELINE = 212;
const DTP_ROWS = [262, 312, 362] as const;
const TBE_HEADER_BASELINE = 512;
const TBE_ROWS = [562, 612, 662] as const;

/** The text items of the page. 12.03.2018 is written twice (rows d1 and t1) on purpose. */
export const SYNTHETIC_LAYOUT: readonly SyntheticTextItem[] = [
  { id: 'title', text: 'Impfungen / Vaccinations', x: 80, baseline: 88, fontSize: 40, kind: 'heading' },
  { id: 'sec-dtp', text: DTP_HEADING, x: 80, baseline: 165, fontSize: 28, kind: 'section' },
  ...columnHeaders('dtp', DTP_HEADER_BASELINE),
  ...row('d1', DTP_ROWS[0], 'Revaxis', '12.03.2018', '1/1', 'XX0001'),
  ...row('d2', DTP_ROWS[1], 'Boostrix Polio', '05.06.2020', '1/2', 'XX0002'),
  ...row('d3', DTP_ROWS[2], 'Td-pur', '17.11.2023', '2/2', 'XX0003'),
  { id: 'sec-tbe', text: TBE_HEADING, x: 80, baseline: 465, fontSize: 28, kind: 'section' },
  ...columnHeaders('tbe', TBE_HEADER_BASELINE),
  ...row('t1', TBE_ROWS[0], 'Encepur N', '12.03.2018', '1/3', 'XX0004'),
  ...row('t2', TBE_ROWS[1], 'FSME-Immun CC', '14.04.2018', '2/3', 'XX0005'),
  ...row('t3', TBE_ROWS[2], 'Ticovac', '09.2021', '3/3', 'XX0006'),
  { id: 'sec-allergy', text: ALLERGY_HEADING, x: 80, baseline: 790, fontSize: 28, kind: 'section' },
  { id: 'allergy-note', text: 'Penicillin?', x: COL.vaccine, baseline: 845, fontSize: ROW_FONT, kind: 'note', row: 'allergy-note' },
];

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const fmt = (n: number): string => String(round3(n));

function charCount(s: string): number {
  return Array.from(s).length;
}

/** One word of a text item with its exact pixel box (every word is drawn as its own <text>). */
export interface SyntheticWord {
  itemId: string;
  index: number;
  text: string;
  /** Left edge and baseline of the drawn word. */
  x: number;
  baseline: number;
  fontSize: number;
  /** Drawn width (the SVG textLength). */
  width: number;
  pixelBox: BoundingBox;
}

/** The words of the layout, in layout order. Words are separated by single spaces in the item text. */
export function syntheticWords(): SyntheticWord[] {
  const words: SyntheticWord[] = [];
  for (const item of SYNTHETIC_LAYOUT) {
    const advance = CHAR_WIDTH * item.fontSize;
    let charIndex = 0;
    item.text.split(' ').forEach((word, index) => {
      const x = round3(item.x + charIndex * advance);
      const width = round3(charCount(word) * advance);
      words.push({
        itemId: item.id,
        index,
        text: word,
        x,
        baseline: item.baseline,
        fontSize: item.fontSize,
        width,
        pixelBox: {
          x,
          y: round3(item.baseline - ASCENT * item.fontSize),
          width,
          height: round3(BOX_HEIGHT * item.fontSize),
        },
      });
      charIndex += charCount(word) + 1;
    });
  }
  return words;
}

/** One OCR token per word; tokens of one text item share its line id. */
export function syntheticTokens(imageId: string, pageIndex: number): OcrToken[] {
  return syntheticWords().map((w) => ({
    id: `${imageId}:${w.itemId}:${w.index}`,
    imageId,
    pageIndex,
    text: w.text,
    pixelBox: { ...w.pixelBox },
    lineId: w.itemId,
  }));
}

/** The OCR frame of the synthetic page: the tokens are in its own pixels, no rotation. */
export function SYNTHETIC_FRAME(imageId: string): OcrFrame {
  return { imageId, width: SYNTHETIC_PAGE.width, height: SYNTHETIC_PAGE.height, orientation: 1 };
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
}

function line(x1: number, y1: number, x2: number, y2: number, width = 1.5): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#9aa5b1" stroke-width="${width}"/>`;
}

function tableLines(headerBaseline: number, rowBaselines: readonly number[]): string[] {
  const top = headerBaseline - 30;
  const bottom = rowBaselines[rowBaselines.length - 1]! + 20;
  const out = [
    `<rect x="${TABLE_LEFT}" y="${top}" width="${TABLE_RIGHT - TABLE_LEFT}" height="${bottom - top}" fill="#f3efe4" fill-opacity="0.5" stroke="#7b8794" stroke-width="2"/>`,
  ];
  out.push(line(TABLE_LEFT, headerBaseline + 20, TABLE_RIGHT, headerBaseline + 20, 2));
  for (const b of rowBaselines.slice(0, -1)) out.push(line(TABLE_LEFT, b + 20, TABLE_RIGHT, b + 20));
  for (const x of [COL.date - 20, COL.dose - 20, COL.lot - 20]) out.push(line(x, top, x, bottom));
  return out;
}

const INK: Record<SyntheticItemKind, string> = {
  heading: '#111827',
  section: '#1f2937',
  column: '#4b5563',
  cell: '#1e3a8a',
  note: '#7f1d1d',
};

/** The page as a standalone SVG document (explicit width/height, light paper, ruled tables, watermark). */
export function buildSyntheticBookletSvg(): string {
  const { width, height } = SYNTHETIC_PAGE;
  const kindOf = new Map(SYNTHETIC_LAYOUT.map((i) => [i.id, i.kind]));
  const texts = syntheticWords().map((w) => {
    const weight = kindOf.get(w.itemId) === 'heading' || kindOf.get(w.itemId) === 'section' ? ' font-weight="700"' : '';
    return (
      `<text x="${fmt(w.x)}" y="${fmt(w.baseline)}" font-family="${FONT_FAMILY}" font-size="${fmt(w.fontSize)}"${weight} ` +
      `fill="${INK[kindOf.get(w.itemId) ?? 'cell']}" textLength="${fmt(w.width)}" lengthAdjust="spacingAndGlyphs">` +
      `${escapeXml(w.text)}</text>`
    );
  });
  const parts = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#fbf8f0"/>`,
    `<rect x="24" y="24" width="${width - 48}" height="${height - 48}" fill="none" stroke="#d6cfbf" stroke-width="2"/>`,
    line(80, 108, TABLE_RIGHT, 108, 2),
    ...tableLines(DTP_HEADER_BASELINE, DTP_ROWS),
    ...tableLines(TBE_HEADER_BASELINE, TBE_ROWS),
    `<rect x="${TABLE_LEFT}" y="812" width="${TABLE_RIGHT - TABLE_LEFT}" height="70" fill="none" stroke="#7b8794" stroke-width="2"/>`,
    `<text x="1000" y="980" text-anchor="middle" font-family="sans-serif" font-size="120" font-weight="700" ` +
      `fill="#b91c1c" fill-opacity="0.14" transform="rotate(-12 1000 980)">SYNTHETIC DEMO</text>`,
    ...texts,
    '</svg>',
  ];
  return parts.join('\n');
}

/** Normalized crop ({x,y,w,h}, fractions of the page) that is exactly the union of a row's token boxes. */
function rowCrop(rowId: string): ImageRegion {
  const ids = new Set(SYNTHETIC_LAYOUT.filter((i) => i.row === rowId).map((i) => i.id));
  const boxes = syntheticWords()
    .filter((w) => ids.has(w.itemId))
    .map((w) => w.pixelBox);
  if (boxes.length === 0) throw new Error(`synthetic layout has no row ${rowId}`);
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.width));
  const y1 = Math.max(...boxes.map((b) => b.y + b.height));
  const { width, height } = SYNTHETIC_PAGE;
  return { x: x0 / width, y: y0 / height, w: (x1 - x0) / width, h: (y1 - y0) / height };
}

/**
 * The evidence situation a demonstration record is built to show:
 * `field` every field locatable by exact token match; `record` only a row box supplied (a reader-style crop);
 * `page` on the page but no box; `missing` the contract's all-zero crop; `multiple` the date is written twice and
 * no anchor is given; `manual` no box, the pharmacist is expected to mark it.
 */
export type SyntheticSituation = 'field' | 'record' | 'page' | 'missing' | 'multiple' | 'manual';

export interface SyntheticScenario {
  id: string;
  situation: SyntheticSituation;
  /**
   * Which adapter shows the situation: `ocr` = evidenceFromOcr over syntheticTokens (fields matched exactly);
   * `reader` = evidenceFromRecord with `crop` as meta.region (what the real reader supplies).
   */
  source: 'ocr' | 'reader';
  /** Field texts exactly as written on the page. */
  fields: Partial<Record<EvidenceField, string>>;
  /** Reader-style row box (contract `crop`): null = none, all zeros = "no box". */
  crop: ImageRegion | null;
  /** i18n key, `evidenceLens.demo.<situation>`. */
  label_key: string;
  /** Layout row the record stands in. */
  row_id: string;
  source_page: number;
  vaccine_id: CatalogueId | null;
  antigen_components: AntigenId[];
  original_vaccine_name: string;
  /** The date exactly as written. */
  date_text: string;
  /** The exact date when the written date is a full date, else null (never padded). */
  iso_date: string | null;
  dose_annotation: string | null;
  lot: string;
  section_heading: string;
}

export const SYNTHETIC_SCENARIOS: readonly SyntheticScenario[] = [
  {
    id: 'synthetic-field',
    situation: 'field',
    source: 'ocr',
    fields: { vaccine_name: 'Boostrix Polio', administration_date: '05.06.2020', dose: '1/2' },
    crop: null,
    label_key: 'evidenceLens.demo.field',
    row_id: 'd2',
    source_page: 1,
    vaccine_id: 'dtap_booster',
    antigen_components: ['diphtheria', 'tetanus', 'pertussis', 'polio'],
    original_vaccine_name: 'Boostrix Polio',
    date_text: '05.06.2020',
    iso_date: '2020-06-05',
    dose_annotation: '1/2',
    lot: 'XX0002',
    section_heading: DTP_HEADING,
  },
  {
    id: 'synthetic-record',
    situation: 'record',
    source: 'reader',
    fields: { vaccine_name: 'Td-pur', administration_date: '17.11.2023', dose: '2/2' },
    crop: rowCrop('d3'),
    label_key: 'evidenceLens.demo.record',
    row_id: 'd3',
    source_page: 1,
    vaccine_id: 'dtap_booster',
    antigen_components: ['tetanus', 'diphtheria'],
    original_vaccine_name: 'Td-pur',
    date_text: '17.11.2023',
    iso_date: '2023-11-17',
    dose_annotation: '2/2',
    lot: 'XX0003',
    section_heading: DTP_HEADING,
  },
  {
    id: 'synthetic-page',
    situation: 'page',
    source: 'reader',
    fields: { vaccine_name: 'FSME-Immun CC', administration_date: '14.04.2018', dose: '2/3' },
    crop: null,
    label_key: 'evidenceLens.demo.page',
    row_id: 't2',
    source_page: 1,
    vaccine_id: 'tbe',
    antigen_components: ['tbe'],
    original_vaccine_name: 'FSME-Immun CC',
    date_text: '14.04.2018',
    iso_date: '2018-04-14',
    dose_annotation: '2/3',
    lot: 'XX0005',
    section_heading: TBE_HEADING,
  },
  {
    id: 'synthetic-missing',
    situation: 'missing',
    source: 'reader',
    fields: { vaccine_name: 'Revaxis', administration_date: '12.03.2018', dose: '1/1' },
    crop: { x: 0, y: 0, w: 0, h: 0 },
    label_key: 'evidenceLens.demo.missing',
    row_id: 'd1',
    source_page: 1,
    vaccine_id: 'dtap_booster',
    antigen_components: ['diphtheria', 'tetanus', 'polio'],
    original_vaccine_name: 'Revaxis',
    date_text: '12.03.2018',
    iso_date: '2018-03-12',
    dose_annotation: '1/1',
    lot: 'XX0001',
    section_heading: DTP_HEADING,
  },
  {
    id: 'synthetic-multiple',
    situation: 'multiple',
    source: 'ocr',
    fields: { vaccine_name: 'Encepur N', administration_date: '12.03.2018', dose: '1/3' },
    crop: null,
    label_key: 'evidenceLens.demo.multiple',
    row_id: 't1',
    source_page: 1,
    vaccine_id: 'tbe',
    antigen_components: ['tbe'],
    original_vaccine_name: 'Encepur N',
    date_text: '12.03.2018',
    iso_date: '2018-03-12',
    dose_annotation: '1/3',
    lot: 'XX0004',
    section_heading: TBE_HEADING,
  },
  {
    id: 'synthetic-manual',
    situation: 'manual',
    source: 'reader',
    fields: { vaccine_name: 'Ticovac', administration_date: '09.2021', dose: '3/3' },
    crop: null,
    label_key: 'evidenceLens.demo.manual',
    row_id: 't3',
    source_page: 1,
    vaccine_id: 'tbe',
    antigen_components: ['tbe'],
    original_vaccine_name: 'Ticovac',
    date_text: '09.2021',
    iso_date: null,
    dose_annotation: '3/3',
    lot: 'XX0006',
    section_heading: TBE_HEADING,
  },
];

/** The allergy note on the page. Its single token matches exactly once, so it is located at field precision. */
export const SYNTHETIC_ALLERGY_NOTE = {
  text: 'Penicillin?',
  field: 'allergy',
  situation: 'field',
  source: 'ocr',
  row_id: 'allergy-note',
  source_page: 1,
} as const satisfies {
  text: string;
  field: EvidenceField;
  situation: SyntheticSituation;
  source: 'ocr' | 'reader';
  row_id: string;
  source_page: number;
};

/**
 * Draws an SVG document into a PNG of the given size. Browser only (Image + canvas). The temporary object URL is
 * revoked on every path.
 */
export function rasterizeSvgToPng(svg: string, width: number, height: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    let revoked = false;
    const revoke = () => {
      if (!revoked) {
        revoked = true;
        URL.revokeObjectURL(url);
      }
    };
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D canvas unavailable');
        ctx.drawImage(img, 0, 0, width, height);
        revoke();
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))), 'image/png');
      } catch (err) {
        revoke();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    img.onerror = () => {
      revoke();
      reject(new Error('SVG could not be loaded'));
    };
    img.src = url;
  });
}
