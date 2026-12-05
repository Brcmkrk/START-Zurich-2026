/**
 * The evidence lens in the counter's booklet step: where a booklet entry came from (page and the reader's row box as
 * sent), the honest "no location" line, the pharmacist's mark, and object URLs that live only as long as the case.
 * Made-up entries and blank files only.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '../i18n';
import type { BookletEntry } from '../types/api';
import { bookletSources, doseKey, noBooklet, type BookletImage } from '../features/counter/model';
import { BookletReading } from '../features/counter/BookletReading';
import {
  CounterLensProvider,
  CounterLensViewer,
  ShowInBookletButton,
  readerLocation,
  type LensTarget,
} from '../features/evidence-lens/counter/CounterLens';

const entry = (over: Partial<BookletEntry>): BookletEntry => ({
  id: 'e',
  vaccine: 'tbe',
  section_heading: 'FSME',
  date: '2016-05-02',
  date_raw: '2.5.16',
  product: 'Encepur',
  lot: null,
  expiry_raw: null,
  confidence: 0.9,
  unclear: false,
  unclear_reason: null,
  alternatives: [],
  counts_for: 'tbe',
  ...over,
});

let n = 0;
const createObjectURL = vi.fn((_: Blob) => `blob:counter-${++n}`);
const revokeObjectURL = vi.fn((_: string) => {});
const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
const originalPointerEvent = window.PointerEvent;

beforeAll(() => {
  if (typeof window.PointerEvent === 'undefined') {
    class PointerEventPolyfill extends MouseEvent {
      pointerId: number;
      pointerType: string;
      isPrimary: boolean;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'mouse';
        this.isPrimary = init.isPrimary ?? true;
      }
    }
    window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
  }
});

beforeEach(async () => {
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  URL.createObjectURL = createObjectURL as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL as typeof URL.revokeObjectURL;
  await act(async () => {
    await i18n.changeLanguage('en-CH');
  });
});

afterEach(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
});

afterAll(async () => {
  window.PointerEvent = originalPointerEvent;
  await i18n.changeLanguage('de-CH');
});

const scan = (page: number): BookletImage => ({
  page,
  name: `page-${page}.jpg`,
  file: new File([new Uint8Array([page])], `page-${page}.jpg`, { type: 'image/jpeg' }),
});

/** jsdom loads no pixels: give the shown page a size, as the browser would on load. */
function loadImage(alt: RegExp) {
  const img = screen.getByAltText(alt) as HTMLImageElement;
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 1000 });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 2000 });
  fireEvent.load(img);
}

const target = (over: Partial<LensTarget> = {}): LensTarget => ({
  key: 'dose:tbe|2016-05-02',
  page: 1,
  crop: { x: 0, y: 0, w: 0, h: 0 },
  label: 'TBE · 02.05.2016',
  ...over,
});

describe('readerLocation', () => {
  it('treats an absent or all-zero row box as no location', () => {
    expect(readerLocation(undefined)).toEqual({ kind: 'none' });
    expect(readerLocation(null)).toEqual({ kind: 'none' });
    expect(readerLocation({ x: 0, y: 0, w: 0, h: 0 })).toEqual({ kind: 'none' });
  });

  it('uses a row box inside the image as the reader sent it', () => {
    expect(readerLocation({ x: 0.1, y: 0.2, w: 0.5, h: 0.05 })).toEqual({
      kind: 'reader',
      box: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 },
    });
  });

  it('never repairs a row box outside the image', () => {
    expect(readerLocation({ x: 0.8, y: 0.2, w: 0.5, h: 0.05 })).toEqual({ kind: 'invalid' });
  });
});

describe('bookletSources', () => {
  it('keeps the page and the row box of each counted dose, keyed like the dose', () => {
    const crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.05 };
    const sources = bookletSources([entry({ id: 'a', crop }), entry({ id: 'b', date: '2019-03-01', date_raw: '1.3.19' })], 3);
    const a = doseKey({ vaccine: 'tbe', date: '2016-05-02' });
    const b = doseKey({ vaccine: 'tbe', date: '2019-03-01' });
    expect(sources[a]).toEqual({ page: 3, crop, dateRaw: '2.5.16', product: 'Encepur' });
    expect(sources[b]).toEqual({ page: 3, crop: null, dateRaw: '1.3.19', product: 'Encepur' });
  });

  it('has no source for entries that are not counted (unclear, or nothing the engine assesses)', () => {
    const sources = bookletSources([entry({ unclear: true }), entry({ id: 'o', counts_for: 'other' })], 1);
    expect(sources).toEqual({});
  });
});

describe('ShowInBookletButton', () => {
  it('shows only when the case has a scan of the entry’s page', () => {
    const onShow = vi.fn();
    render(
      <CounterLensProvider images={[scan(1)]}>
        <ShowInBookletButton target={target()} onShow={onShow} />
        <ShowInBookletButton target={target({ key: 'other', page: 2 })} onShow={onShow} />
      </CounterLensProvider>,
    );
    const buttons = screen.getAllByRole('button', { name: /^Show in booklet/ });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName('Show in booklet: TBE · 02.05.2016');
    fireEvent.click(buttons[0]!);
    expect(onShow).toHaveBeenCalledWith(target());
  });

  it('renders nothing outside the counter', () => {
    const { container } = render(<ShowInBookletButton target={target()} onShow={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('CounterLensViewer', () => {
  it('shows the page with the honest reason when the reader gave no location', () => {
    render(
      <CounterLensProvider images={[scan(1), scan(2)]}>
        <CounterLensViewer target={target()} />
      </CounterLensProvider>,
    );
    const lens = screen.getByTestId('counter-lens');
    expect(lens).toHaveAttribute('data-location', 'none');
    expect(within(lens).getByRole('heading')).toHaveTextContent('Original evidence: TBE · 02.05.2016 · Booklet page 1');
    expect(lens).toHaveTextContent('Page known, location unavailable. The booklet reader gave no location for this entry.');
    expect(screen.queryByTestId('evidence-overlay')).toBeNull();
  });

  it('draws a usable reader box, labelled as estimated and not checked', () => {
    render(
      <CounterLensProvider images={[scan(1)]}>
        <CounterLensViewer target={target({ crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.05 } })} />
      </CounterLensProvider>,
    );
    loadImage(/page 1/);
    const lens = screen.getByTestId('counter-lens');
    expect(lens).toHaveAttribute('data-location', 'reader');
    expect(lens).toHaveTextContent('region estimated by the booklet reader, not checked');
  });

  it('does not use a reader box outside the image', () => {
    render(
      <CounterLensProvider images={[scan(1)]}>
        <CounterLensViewer target={target({ crop: { x: 0.9, y: 0.2, w: 0.5, h: 0.05 } })} />
      </CounterLensProvider>,
    );
    const lens = screen.getByTestId('counter-lens');
    expect(lens).toHaveAttribute('data-location', 'invalid');
    expect(lens).toHaveTextContent('lies outside the image and is not used');
  });

  it('says the page is missing when the entry’s page is not among the scans', () => {
    render(
      <CounterLensProvider images={[scan(1)]}>
        <CounterLensViewer target={target({ page: 4 })} />
      </CounterLensProvider>,
    );
    expect(screen.getByTestId('counter-lens')).toHaveAttribute('data-location', 'missing');
    expect(screen.queryByRole('button', { name: 'Locate manually' })).toBeNull();
  });

  it('keeps a pharmacist’s mark for the case, labelled as theirs, and removes it on request', () => {
    const view = (
      <CounterLensViewer target={target()} />
    );
    const { rerender } = render(<CounterLensProvider images={[scan(1)]}>{view}</CounterLensProvider>);
    loadImage(/page 1/);
    fireEvent.click(screen.getByRole('button', { name: 'Locate manually' }));
    const viewport = screen.getByRole('group', { name: 'Page image' });
    viewport.focus();
    fireEvent.keyDown(viewport, { key: 'Enter' });
    fireEvent.keyDown(viewport, { key: 'Enter' });
    const lens = screen.getByTestId('counter-lens');
    expect(lens).toHaveAttribute('data-location', 'manual');
    expect(lens).toHaveTextContent('Marked by pharmacist. A mark shows where you found the value. It does not confirm the value.');
    expect(screen.getByRole('status')).toHaveTextContent('Region marked by pharmacist.');

    fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }));
    expect(screen.getByTestId('counter-lens')).toHaveAttribute('data-location', 'none');

    // marked again, then a new case (no scans) forgets it
    fireEvent.click(screen.getByRole('button', { name: 'Locate manually' }));
    fireEvent.keyDown(viewport, { key: 'Enter' });
    fireEvent.keyDown(viewport, { key: 'Enter' });
    expect(screen.getByTestId('counter-lens')).toHaveAttribute('data-location', 'manual');
    rerender(<CounterLensProvider images={[]}>{view}</CounterLensProvider>);
    expect(screen.queryByTestId('counter-lens')).toBeNull();
    rerender(<CounterLensProvider images={[scan(1)]}>{view}</CounterLensProvider>);
    expect(screen.getByTestId('counter-lens')).toHaveAttribute('data-location', 'none');
  });

  it('shows the case’s scans without an entry in the booklet step: no location line, no marking', () => {
    render(
      <CounterLensProvider images={[scan(1), scan(2)]}>
        <CounterLensViewer target={target({ key: 'photos', crop: null, label: 'Booklet' })} pagesOnly />
      </CounterLensProvider>,
    );
    const lens = screen.getByTestId('counter-lens');
    expect(lens).toHaveAttribute('data-location', 'pages');
    expect(within(lens).getByRole('heading')).toHaveTextContent(/^Original evidence: Booklet$/);
    expect(lens).not.toHaveTextContent('location unavailable');
    expect(screen.queryByRole('button', { name: 'Locate manually' })).toBeNull();
  });
});

describe('CounterLensProvider: object URLs', () => {
  it('makes one URL per scan, revokes a scan’s URL when it leaves the case, and all on unmount', () => {
    const one = scan(1);
    const two = scan(2);
    const view = <CounterLensViewer target={target()} />;
    const { rerender, unmount } = render(<CounterLensProvider images={[one]}>{view}</CounterLensProvider>);
    rerender(<CounterLensProvider images={[one, two]}>{view}</CounterLensProvider>);
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    rerender(<CounterLensProvider images={[two]}>{view}</CounterLensProvider>);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:counter-' + (n - 1));
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenLastCalledWith('blob:counter-' + n);
  });

  it('shows nothing without object URLs (an old browser)', () => {
    // @ts-expect-error: a browser without object URLs
    URL.createObjectURL = undefined;
    render(
      <CounterLensProvider images={[scan(1)]}>
        <ShowInBookletButton target={target()} onShow={() => {}} />
        <CounterLensViewer target={target()} />
      </CounterLensProvider>,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('counter-lens')).toBeNull();
  });
});

describe('BookletReading', () => {
  const photo = (n: number) => new File([new Uint8Array([n])], `p${n}.jpg`, { type: 'image/jpeg' });

  it('shows the photo being read, the batch and the seconds, and revokes its pictures when the read ends', () => {
    vi.useFakeTimers();
    try {
      const files = [photo(1), photo(2)];
      const reading = { ...noBooklet(), reading: true, progress: { done: 1, total: 2, files } };
      const { rerender } = render(<BookletReading booklet={reading} />);
      const card = screen.getByTestId('booklet-reading');
      expect(card.querySelector('.cx-reading-scan img')).toHaveAttribute('src', 'blob:counter-' + n);
      const strip = card.querySelectorAll('.cx-reading-strip li');
      expect([...strip].map((li) => li.getAttribute('data-state'))).toEqual(['done', 'now']);
      expect(card).toHaveTextContent('for 0 s');
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(card).toHaveTextContent('for 3 s');
      expect(card).toHaveTextContent('The reader copies each entry');
      rerender(<BookletReading booklet={{ ...reading, reading: false, progress: null }} />);
      expect(screen.queryByTestId('booklet-reading')).toBeNull();
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows nothing when not reading, and no strip for a single photo', () => {
    const { rerender } = render(<BookletReading booklet={noBooklet()} />);
    expect(screen.queryByTestId('booklet-reading')).toBeNull();
    rerender(<BookletReading booklet={{ ...noBooklet(), reading: true, progress: { done: 0, total: 1, files: [photo(1)] } }} />);
    expect(screen.getByTestId('booklet-reading').querySelector('.cx-reading-strip')).toBeNull();
  });
});
