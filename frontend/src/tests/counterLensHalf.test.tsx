/**
 * The half of the photo an entry was read from (contract photo_half): when the reader gives no row box but cut the
 * photo into its two pages itself, the lens outlines that half on the scan, tints the rest and says so. Never called a
 * row box. Drawn only on a scan the browser shows exactly as stored (EXIF orientation 1). Made-up entries only.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '../i18n';
import type { BookletEntry } from '../types/api';
import { bookletDoses, bookletSources, doseKey, type BookletImage } from '../features/counter/model';
import { parseBookletRead } from '../lib/api/schemas';
import {
  CounterLensProvider,
  CounterLensViewer,
  halfLocation,
  rowOutline,
  type LensTarget,
} from '../features/evidence-lens/counter/CounterLens';

const RIGHT = { x: 0.48, y: 0, w: 0.52, h: 1 };
const LEFT = { x: 0, y: 0, w: 0.52, h: 1 };
const ZERO = { x: 0, y: 0, w: 0, h: 0 };

const entry = (over: Partial<BookletEntry>): BookletEntry => ({
  id: 'e',
  vaccine: 'tbe',
  section_heading: 'FSME',
  date: '2013-02-11',
  date_raw: '11.2.13',
  product: 'Encepur',
  lot: null,
  expiry_raw: null,
  confidence: 0.95,
  unclear: false,
  unclear_reason: null,
  alternatives: [],
  counts_for: 'tbe',
  crop: ZERO,
  ...over,
});

/** A JPEG head with no orientation tag (start of scan straight away): the browser draws it as stored. */
const UPRIGHT = [0xff, 0xd8, 0xff, 0xda, 0x00, 0x02];
/** A JPEG head whose Exif says orientation 6 (shown turned 90 degrees). */
const TURNED = [
  0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00,
  0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xff, 0xda,
];

const scan = (page: number, bytes: number[]): BookletImage => ({
  page,
  name: `page-${page}.jpg`,
  file: new File([new Uint8Array(bytes)], `page-${page}.jpg`, { type: 'image/jpeg' }),
});

const target = (over: Partial<LensTarget> = {}): LensTarget => ({
  key: 'dose:tbe|2013-02-11',
  page: 1,
  crop: ZERO,
  half: RIGHT,
  label: 'TBE · 11.02.2013',
  ...over,
});

function loadImage() {
  const img = screen.getByAltText(/page 1/) as HTMLImageElement;
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 2000 });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 1000 });
  fireEvent.load(img);
}

let n = 0;
const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

beforeEach(async () => {
  URL.createObjectURL = vi.fn(() => `blob:half-${++n}`) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
  await act(async () => {
    await i18n.changeLanguage('en-CH');
  });
});

afterEach(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
});

afterAll(async () => {
  await i18n.changeLanguage('de-CH');
});

describe('photo_half in the reader answer', () => {
  it('is kept by the response schema, and null is accepted', () => {
    const read = parseBookletRead({
      booklet_id: 'upload',
      entries: [entry({ id: 'a', photo_half: RIGHT }), entry({ id: 'b', photo_half: null })],
    });
    expect(read.entries.map((e) => e.photo_half)).toEqual([RIGHT, null]);
  });

  it('travels with a counted dose, an entry to check and an unread entry', () => {
    const counted = entry({ id: 'a', photo_half: RIGHT });
    const check = entry({ id: 'b', date: '2012-09-23', date_raw: '23.9.12', unclear: true, unclear_reason: 'x', photo_half: LEFT });
    const unread = entry({ id: 'c', vaccine: null, counts_for: null, date: null, date_raw: '?', photo_half: LEFT });
    const out = bookletDoses([counted, check, unread], 1);
    expect(out.toCheck[0]!.half).toEqual(LEFT);
    expect(out.unread[0]!.half).toEqual(LEFT);
    expect(bookletSources([counted], 1)[doseKey({ vaccine: 'tbe', date: '2013-02-11' })]!.half).toEqual(RIGHT);
    // no half from the reader: none in the source either
    expect(bookletSources([entry({ id: 'd' })], 1)[doseKey({ vaccine: 'tbe', date: '2013-02-11' })]).not.toHaveProperty('half');
  });
});

describe('halfLocation', () => {
  it('gives the half only for a scan drawn as stored, and never repairs one outside the image', () => {
    expect(halfLocation(RIGHT, 1)).toEqual({ kind: 'half', box: { x: 0.48, y: 0, width: 0.52, height: 1 } });
    expect(halfLocation(RIGHT, 6)).toBeNull();
    expect(halfLocation(RIGHT, 3)).toBeNull();
    expect(halfLocation(RIGHT, null)).toBeNull();
    expect(halfLocation(null, 1)).toBeNull();
    expect(halfLocation(undefined, 1)).toBeNull();
    expect(halfLocation({ x: 0.6, y: 0, w: 0.52, h: 1 }, 1)).toBeNull();
  });
});

describe('CounterLensViewer with a half', () => {
  it('outlines the half the entry was read from, tints the rest and names it as a half, not a row box', async () => {
    render(
      <CounterLensProvider images={[scan(1, UPRIGHT)]}>
        <CounterLensViewer target={target()} />
      </CounterLensProvider>,
    );
    const lens = screen.getByTestId('counter-lens');
    await waitFor(() => expect(lens).toHaveAttribute('data-location', 'half'));
    loadImage();
    expect(lens).toHaveTextContent(
      'Read from this half of the photo. The reader gives the half of the photo it read this entry from, not the row itself.',
    );
    expect(lens).not.toHaveTextContent('Only the whole entry is located');
    expect(lens).not.toHaveTextContent('region estimated by the booklet reader');
    const rect = screen.getByTestId('evidence-overlay');
    expect(rect).toHaveAttribute('data-dim-outside', 'true');
    // the right cut of a 2000 x 1000 scan: x 960..2000
    expect(rect).toHaveAttribute('x', '960');
    expect(rect).toHaveAttribute('width', '1040');
    expect(rect).toHaveAttribute('height', '1000');
    expect(screen.getByTestId('evidence-overlay-dim')).toHaveAttribute('fill-rule', 'evenodd');
    expect(rect.querySelector('title')).toHaveTextContent('Read from this half of the photo');
  });

  it('draws no half on a scan stored turned (the half on screen might not be the half the reader cut)', async () => {
    render(
      <CounterLensProvider images={[scan(1, TURNED)]}>
        <CounterLensViewer target={target()} />
      </CounterLensProvider>,
    );
    loadImage();
    // give the orientation read time to finish, then the lens still says no location
    await act(async () => {
      await new Promise((ok) => setTimeout(ok, 20));
    });
    const lens = screen.getByTestId('counter-lens');
    expect(lens).toHaveAttribute('data-location', 'none');
    expect(screen.queryByTestId('evidence-overlay')).toBeNull();
    expect(screen.queryByTestId('evidence-overlay-dim')).toBeNull();
  });

  it('prefers the reader’s row box when it gave one', async () => {
    render(
      <CounterLensProvider images={[scan(1, UPRIGHT)]}>
        <CounterLensViewer target={target({ crop: { x: 0.5, y: 0.2, w: 0.4, h: 0.05 } })} />
      </CounterLensProvider>,
    );
    await act(async () => {
      await new Promise((ok) => setTimeout(ok, 20));
    });
    expect(screen.getByTestId('counter-lens')).toHaveAttribute('data-location', 'reader');
  });

  it('says it in German and French', async () => {
    for (const [lang, text] of [
      ['de-CH', 'Aus dieser Hälfte des Fotos gelesen'],
      ['fr-CH', 'Lu dans cette moitié de la photo'],
    ] as const) {
      await act(async () => {
        await i18n.changeLanguage(lang);
      });
      const { unmount } = render(
        <CounterLensProvider images={[scan(1, UPRIGHT)]}>
          <CounterLensViewer target={target()} />
        </CounterLensProvider>,
      );
      const lens = screen.getByTestId('counter-lens');
      await waitFor(() => expect(lens).toHaveAttribute('data-location', 'half'));
      expect(lens).toHaveTextContent(text);
      unmount();
    }
  });
});

describe('row_outline: the exact row', () => {
  const ROW: [number, number][] = [
    [0.55, 0.3],
    [0.95, 0.32],
    [0.95, 0.37],
    [0.55, 0.35],
  ];

  it('is kept by the response schema and travels with a counted dose', () => {
    const read = parseBookletRead({ booklet_id: 'b', entries: [entry({ crop: { x: 0.55, y: 0.3, w: 0.4, h: 0.07 }, row_outline: ROW })] });
    expect(read.entries[0]!.row_outline).toEqual(ROW);
    const d = bookletDoses(read.entries, 1).doses[0]!;
    expect(bookletSources(read.entries, 1)[doseKey(d)]!.outline).toEqual(ROW);
    expect(() => parseBookletRead({ booklet_id: 'b', entries: [entry({ row_outline: ROW.slice(0, 3) })] })).toThrow();
  });

  it('is drawn only when all four corners lie on the image', () => {
    expect(rowOutline(ROW)).toEqual(ROW);
    expect(rowOutline(null)).toBeNull();
    expect(rowOutline(ROW.slice(0, 3))).toBeNull();
    expect(rowOutline([...ROW.slice(0, 3), [1.2, 0.35]])).toBeNull();
    expect(rowOutline([...ROW.slice(0, 3), [Number.NaN, 0.35]])).toBeNull();
  });

  it('outlines the row itself and tints the rest of the page', async () => {
    render(
      <CounterLensProvider images={[scan(1, UPRIGHT)]}>
        <CounterLensViewer target={target({ crop: { x: 0.55, y: 0.3, w: 0.4, h: 0.07 }, outline: ROW })} />
      </CounterLensProvider>,
    );
    const lens = screen.getByTestId('counter-lens');
    await waitFor(() => expect(lens).toHaveAttribute('data-location', 'reader'));
    loadImage();
    const shape = screen.getByTestId('evidence-overlay');
    expect(shape.tagName.toLowerCase()).toBe('polygon');
    // corners of a 2000 x 1000 scan
    expect(shape).toHaveAttribute('points', '1100,300 1900,320 1900,370 1100,350');
    expect(shape).toHaveAttribute('data-dim-outside', 'true');
    expect(screen.getByTestId('evidence-overlay-dim')).toHaveAttribute('fill-rule', 'evenodd');
  });

  it('falls back to the row box when the outline is unusable', async () => {
    render(
      <CounterLensProvider images={[scan(1, UPRIGHT)]}>
        <CounterLensViewer target={target({ crop: { x: 0.55, y: 0.3, w: 0.4, h: 0.07 }, outline: [[0, 0]] })} />
      </CounterLensProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('counter-lens')).toHaveAttribute('data-location', 'reader'));
    loadImage();
    expect(screen.getByTestId('evidence-overlay').tagName.toLowerCase()).toBe('rect');
  });
});
