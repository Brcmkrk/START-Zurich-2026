import { useState } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '../i18n';
import type { BoundingBox, OverlayRegion, OverlayTone } from '../features/evidence-lens/model';
import {
  EvidenceImageViewer,
  type EvidenceImageViewerProps,
  type ViewerPage,
} from '../features/evidence-lens/viewer/EvidenceImageViewer';

// jsdom has no PointerEvent; a MouseEvent with the pointer fields is enough for React's pointer handlers.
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
  await act(async () => {
    await i18n.changeLanguage('en-CH');
  });
});

afterAll(async () => {
  window.PointerEvent = originalPointerEvent;
  await i18n.changeLanguage('de-CH');
});

// jsdom has no layout: the viewer falls back to an 800 x 560 viewport. A 1000 x 2000 page then fits at scale 0.28,
// 280 x 560 px, 260 px from the left.
const PAGES: ViewerPage[] = [1, 2, 3].map((n) => ({
  imageId: `img-${n}`,
  page: n,
  url: `blob:page-${n}`,
  alt: `Vaccination booklet, page ${n}`,
  naturalSize: { width: 1000, height: 2000 },
}));

function overlay(
  id: string,
  imageId: string,
  boundingBox: BoundingBox,
  tone: OverlayTone,
  label: string,
  extra: Partial<OverlayRegion> & { origin?: OverlayRegion['region']['origin']; polygon?: [number, number][] } = {},
): OverlayRegion {
  const { origin = 'reader', polygon, ...rest } = extra;
  return {
    region: {
      id,
      imageId,
      pageIndex: Number(imageId.slice(-1)),
      coordinateSpace: 'normalized',
      boundingBox,
      origin,
      ...(polygon ? { polygon } : {}),
    },
    tone,
    label,
    ...rest,
  };
}

type HarnessProps = Partial<Omit<EvidenceImageViewerProps, 'currentImageId' | 'onPageChange'>> & {
  initial?: string | null;
  onPageChange?: (id: string) => void;
};

function Harness({ initial = 'img-1', onPageChange, ...props }: HarnessProps) {
  const [current, setCurrent] = useState<string | null>(initial);
  return (
    <EvidenceImageViewer
      pages={PAGES}
      overlays={[]}
      focusKey={null}
      focusBox={null}
      locate={null}
      {...props}
      currentImageId={current}
      onPageChange={(id) => {
        onPageChange?.(id);
        setCurrent(id);
      }}
    />
  );
}

const stage = () => screen.getByTestId('evidence-stage');
const viewport = () => screen.getByRole('group', { name: 'Page image' });
const zoomOf = () => Number(stage().dataset.zoom);

function matrixOf(el: HTMLElement): number[] {
  const m = /matrix\(([^)]+)\)/.exec(el.style.transform);
  expect(m, `transform "${el.style.transform}"`).not.toBeNull();
  return m![1]!.split(',').map(Number);
}

function key(k: string, init: Partial<KeyboardEventInit> = {}) {
  fireEvent.keyDown(viewport(), { key: k, ...init });
}

describe('EvidenceImageViewer: rendering', () => {
  it('renders the page with its natural size under one fitted transform', () => {
    render(<Harness />);
    const img = screen.getByRole('img', { name: 'Vaccination booklet, page 1' });
    expect(img).toHaveAttribute('src', 'blob:page-1');
    expect(stage()).toContainElement(img);
    expect(stage().style.width).toBe('1000px');
    expect(stage().style.height).toBe('2000px');
    expect(stage().style.transformOrigin).toBe('0 0');
    const [a, b, c, d, e, f] = matrixOf(stage());
    expect(a).toBeCloseTo(0.28, 9);
    expect(b).toBeCloseTo(0, 9);
    expect(c).toBeCloseTo(0, 9);
    expect(d).toBeCloseTo(0.28, 9);
    expect(e).toBeCloseTo(260, 6);
    expect(f).toBeCloseTo(0, 6);
    expect(zoomOf()).toBe(1);
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(viewport()).toHaveAttribute('tabindex', '0');
    expect(viewport().getAttribute('aria-describedby')).toBeTruthy();
  });

  it('draws only the current page overlays, in image pixels, inside one SVG sharing the image transform', () => {
    render(
      <Harness
        overlays={[
          overlay('date', 'img-1', { x: 0.1, y: 0.25, width: 0.3, height: 0.05 }, 'selected', 'Administration date'),
          overlay('alt', 'img-1', { x: 0.5, y: 0.6, width: 0.2, height: 0.04 }, 'unclear', 'Possible date', {
            candidate: true,
          }),
          overlay('poly', 'img-1', { x: 0.1, y: 0.1, width: 0.2, height: 0.1 }, 'neutral', 'Vaccine name', {
            polygon: [
              [0.1, 0.1],
              [0.3, 0.1],
              [0.3, 0.2],
              [0.1, 0.2],
            ],
          }),
          overlay('other', 'img-2', { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, 'confirmed', 'On page two'),
        ]}
      />,
    );
    const shapes = screen.getAllByTestId('evidence-overlay');
    expect(shapes.map((s) => s.getAttribute('data-region-id'))).toEqual(['date', 'alt', 'poly']);
    const svg = shapes[0]!.closest('svg')!;
    expect(stage()).toContainElement(svg as unknown as HTMLElement);
    expect(svg).toHaveAttribute('viewBox', '0 0 1000 2000');
    expect(svg).toHaveAttribute('preserveAspectRatio', 'none');

    const date = shapes[0]!;
    expect(date.tagName.toLowerCase()).toBe('rect');
    expect(Number(date.getAttribute('x'))).toBeCloseTo(100, 9);
    expect(Number(date.getAttribute('y'))).toBeCloseTo(500, 9);
    expect(Number(date.getAttribute('width'))).toBeCloseTo(300, 9);
    expect(Number(date.getAttribute('height'))).toBeCloseTo(100, 9);
    expect(date).toHaveAttribute('vector-effect', 'non-scaling-stroke');
    expect(date).toHaveAttribute('stroke', '#c2410c');
    expect(Number(date.getAttribute('fill-opacity'))).toBeLessThanOrEqual(0.12);
    expect(date).not.toHaveAttribute('stroke-dasharray');

    expect(shapes[1]).toHaveAttribute('stroke-dasharray');
    expect(shapes[2]!.tagName.toLowerCase()).toBe('polygon');
    expect(shapes[2]).toHaveAttribute('points', '100,200 300,200 300,400 100,400');
    expect(screen.queryByText('On page two')).not.toBeInTheDocument();
  });

  it('pairs every tone with text: an SVG title per overlay and a visible legend with icons', () => {
    render(
      <Harness
        overlays={[
          overlay('date', 'img-1', { x: 0.1, y: 0.25, width: 0.3, height: 0.05 }, 'selected', 'Administration date'),
          overlay('alt', 'img-1', { x: 0.5, y: 0.6, width: 0.2, height: 0.04 }, 'unclear', 'Possible date', {
            candidate: true,
          }),
          overlay('mine', 'img-1', { x: 0.2, y: 0.7, width: 0.2, height: 0.04 }, 'confirmed', 'Dose', {
            origin: 'manual',
          }),
        ]}
      />,
    );
    const titles = screen.getAllByTestId('evidence-overlay').map((shape) => shape.querySelector('title')?.textContent);
    expect(titles).toEqual(['Administration date', 'Possible date', 'Dose']);
    const legend = screen.getByRole('list', { name: 'Marked regions' });
    const items = within(legend).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Administration date (Selected)',
      'Possible date (Unclear · possible place)',
      'Dose (Confirmed · Marked by pharmacist)',
    ]);
    for (const li of items) expect(li.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it('shows the missing message instead of an image when the current page is absent', () => {
    render(
      <Harness
        initial="removed"
        missingMessage="The page image was removed. The entry stays as read."
        overlays={[overlay('x', 'removed', { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, 'selected', 'Gone')]}
      />,
    );
    expect(screen.getByText('The page image was removed. The entry stays as read.')).toBeInTheDocument();
    expect(screen.queryByTestId('evidence-stage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-overlay')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Marked regions' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('has an honest default message when no missingMessage is given', () => {
    render(<Harness initial={null} />);
    expect(screen.getByText('This page image is no longer available.')).toBeInTheDocument();
  });

  it('replaces the image by an error message, without overlays, when it cannot be loaded', () => {
    render(
      <Harness overlays={[overlay('d', 'img-1', { x: 0.1, y: 0.1, width: 0.2, height: 0.05 }, 'selected', 'Date')]} />,
    );
    expect(screen.getAllByTestId('evidence-overlay')).toHaveLength(1);
    fireEvent.error(screen.getByRole('img', { name: 'Vaccination booklet, page 1' }));
    expect(screen.getByText(/This page image cannot be displayed/)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Vaccination booklet, page 1' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-overlay')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Marked regions' })).not.toBeInTheDocument();
  });

  it('uses the decoded size from onLoad when no naturalSize is given', () => {
    const pages: ViewerPage[] = [{ imageId: 'img-9', page: 1, url: 'blob:nine', alt: 'Page nine' }];
    const { container } = render(
      <EvidenceImageViewer
        pages={pages}
        currentImageId="img-9"
        onPageChange={() => {}}
        overlays={[]}
        focusKey={null}
        focusBox={null}
        locate={null}
      />,
    );
    expect(screen.getByText('Loading the page image …')).toBeInTheDocument();
    // Hidden (visibility) until it has a size, so it has no accessible name yet.
    const img = container.querySelector('img')!;
    expect(img).toHaveAttribute('alt', 'Page nine');
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 2000 });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 1000 });
    fireEvent.load(img);
    expect(stage().style.width).toBe('2000px');
    const [a, , , , e, f] = matrixOf(stage());
    expect(a).toBeCloseTo(0.4, 9);
    expect(e).toBeCloseTo(0, 6);
    expect(f).toBeCloseTo(80, 6);
    expect(screen.queryByText('Loading the page image …')).not.toBeInTheDocument();
  });
});

describe('EvidenceImageViewer: toolbar and keyboard', () => {
  it('zooms, rotates, resets and changes page from the toolbar', () => {
    const onPageChange = vi.fn();
    render(<Harness onPageChange={onPageChange} />);
    const button = (name: string) => screen.getByRole('button', { name });

    expect(button('Zoom out')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Previous page')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button('Zoom in'));
    expect(zoomOf()).toBe(1.25);
    fireEvent.click(button('Zoom in'));
    expect(zoomOf()).toBe(1.563);
    fireEvent.click(button('Zoom out'));
    expect(zoomOf()).toBe(1.25);
    fireEvent.click(button('Rotate 90°'));
    expect(stage().dataset.rotation).toBe('90');
    expect(zoomOf()).toBe(1.25);
    fireEvent.click(button('Reset view'));
    expect(zoomOf()).toBe(1);
    expect(stage().dataset.rotation).toBe('90');

    fireEvent.click(button('Next page'));
    expect(onPageChange).toHaveBeenLastCalledWith('img-2');
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Vaccination booklet, page 2' })).toBeInTheDocument();
    fireEvent.click(button('Next page'));
    expect(onPageChange).toHaveBeenLastCalledWith('img-3');
    expect(button('Next page')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button('Next page'));
    expect(onPageChange).toHaveBeenCalledTimes(2);
    fireEvent.click(button('Previous page'));
    expect(onPageChange).toHaveBeenLastCalledWith('img-2');
  });

  it('gives every toolbar button an accessible name and a 44px target', () => {
    render(<Harness />);
    for (const name of ['Previous page', 'Next page', 'Zoom out', 'Zoom in', 'Reset view', 'Rotate 90°', 'Expanded view']) {
      const b = screen.getByRole('button', { name });
      expect(b.tagName).toBe('BUTTON');
      expect(b).toHaveClass('size-11');
    }
  });

  it('handles + - 0, arrow keys and PageUp/PageDown on the focused viewport', () => {
    const onPageChange = vi.fn();
    render(<Harness onPageChange={onPageChange} />);
    viewport().focus();
    key('+');
    expect(zoomOf()).toBe(1.25);
    key('+');
    expect(zoomOf()).toBe(1.563);
    const before = matrixOf(stage())[4]!;
    key('ArrowRight');
    expect(matrixOf(stage())[4]!).toBeCloseTo(before - 48, 6);
    key('-');
    expect(zoomOf()).toBe(1.25);
    key('0');
    expect(zoomOf()).toBe(1);
    expect(matrixOf(stage())[4]!).toBeCloseTo(260, 6);
    key('PageDown');
    expect(onPageChange).toHaveBeenLastCalledWith('img-2');
    key('PageUp');
    expect(onPageChange).toHaveBeenLastCalledWith('img-1');
  });

  it('pans with a pointer drag when zoomed in', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    const [, , , , e0, f0] = matrixOf(stage());
    fireEvent.pointerDown(viewport(), { pointerId: 7, clientX: 400, clientY: 280, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 7, clientX: 430, clientY: 260, isPrimary: true });
    fireEvent.pointerUp(viewport(), { pointerId: 7, clientX: 430, clientY: 260, isPrimary: true });
    const [, , , , e1, f1] = matrixOf(stage());
    expect(e1! - e0!).toBeCloseTo(30, 6);
    expect(f1! - f0!).toBeCloseTo(-20, 6);
  });

  it('opens and leaves the expanded view (fallback without the Fullscreen API; Escape leaves)', () => {
    const { container } = render(<Harness />);
    const root = container.firstElementChild as HTMLElement;
    fireEvent.click(screen.getByRole('button', { name: 'Expanded view' }));
    expect(root).toHaveAttribute('data-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Leave expanded view' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(root).not.toHaveAttribute('data-expanded');
    expect(screen.getByRole('button', { name: 'Expanded view' })).toBeInTheDocument();
  });
});

describe('EvidenceImageViewer: focus', () => {
  const box = { x: 0.35, y: 0.475, width: 0.3, height: 0.05 };

  it('moves to the focus box on a new key and keeps the user zoom for the same key', () => {
    const { rerender } = render(<Harness focusKey="a" focusBox={box} />);
    expect(zoomOf()).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(zoomOf()).toBe(2.4);
    rerender(<Harness focusKey="a" focusBox={{ ...box }} />);
    expect(zoomOf()).toBe(2.4);
    rerender(<Harness focusKey="b" focusBox={{ x: 0, y: 0, width: 0.01, height: 0.01 }} />);
    expect(zoomOf()).toBe(4);
  });

  it('waits for the page the focus belongs to, and fits on a page change', () => {
    const { rerender } = render(<Harness focusKey="a" focusBox={box} focusImageId="img-2" />);
    expect(zoomOf()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(zoomOf()).toBe(3);
    rerender(<Harness focusKey="a" focusBox={box} focusImageId="img-2" />);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(zoomOf()).toBe(1);
  });
});

describe('EvidenceImageViewer: locate mode', () => {
  function locate(overrides: Partial<{ onConfirm: (b: BoundingBox) => void; onCancel: () => void }> = {}) {
    return { active: true, onConfirm: vi.fn(), onCancel: vi.fn(), ...overrides };
  }

  it('places, moves and resizes a box with the keyboard and confirms the normalized box', () => {
    const l = locate();
    render(<Harness locate={l} />);
    expect(screen.getByText(/Manual locating is on/)).toBeInTheDocument();
    viewport().focus();
    key('Enter');
    const draft = screen.getByTestId('evidence-draft');
    expect(Number(draft.getAttribute('x'))).toBeCloseTo(400, 6);
    expect(Number(draft.getAttribute('y'))).toBeCloseTo(920, 6);
    expect(Number(draft.getAttribute('width'))).toBeCloseTo(200, 6);
    expect(Number(draft.getAttribute('height'))).toBeCloseTo(160, 6);
    expect(screen.getByText('Rectangle placed. Confirm it or draw it again.')).toBeInTheDocument();
    key('ArrowRight');
    key('ArrowDown', { shiftKey: true });
    key('ArrowRight', { altKey: true });
    expect(l.onConfirm).not.toHaveBeenCalled();
    key('Enter');
    expect(l.onConfirm).toHaveBeenCalledTimes(1);
    expect(l.onConfirm).toHaveBeenCalledWith({ x: 0.41, y: 0.51, width: 0.21, height: 0.08 });
  });

  it('confirms with the button too, and Redraw clears the box', () => {
    const l = locate();
    render(<Harness locate={l} />);
    viewport().focus();
    key('Enter');
    fireEvent.click(screen.getByRole('button', { name: 'Redraw' }));
    expect(screen.queryByTestId('evidence-draft')).not.toBeInTheDocument();
    expect(viewport()).toHaveFocus();
    key('Enter');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm region' }));
    expect(l.onConfirm).toHaveBeenCalledWith({ x: 0.4, y: 0.46, width: 0.2, height: 0.08 });
  });

  it('cancels with Escape and with the Cancel button', () => {
    const l = locate();
    render(<Harness locate={l} />);
    viewport().focus();
    key('Escape');
    expect(l.onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(l.onCancel).toHaveBeenCalledTimes(2);
    expect(l.onConfirm).not.toHaveBeenCalled();
  });

  it('refuses a box smaller than 0.5% of a dimension', () => {
    const l = locate();
    render(<Harness locate={l} />);
    viewport().focus();
    key('Enter');
    for (let i = 0; i < 20; i += 1) key('ArrowLeft', { altKey: true });
    key('Enter');
    expect(l.onConfirm).not.toHaveBeenCalled();
    expect(screen.getAllByText('The rectangle is too small. Draw it around the whole entry.').length).toBeGreaterThan(0);
  });

  it('draws a rectangle with the pointer in image coordinates (panning off)', () => {
    const l = locate();
    render(<Harness locate={l} />);
    const before = stage().style.transform;
    // Client (288, 56) is image pixel (100, 200); client (400, 280) is image pixel (500, 1000).
    fireEvent.pointerDown(viewport(), { pointerId: 1, clientX: 288, clientY: 56, isPrimary: true });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 400, clientY: 280, isPrimary: true });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 400, clientY: 280, isPrimary: true });
    expect(stage().style.transform).toBe(before);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm region' }));
    expect(l.onConfirm).toHaveBeenCalledWith({ x: 0.1, y: 0.1, width: 0.4, height: 0.4 });
  });

  it('refuses a click without a drag as too small', () => {
    const l = locate();
    render(<Harness locate={l} />);
    fireEvent.pointerDown(viewport(), { pointerId: 1, clientX: 300, clientY: 100, isPrimary: true });
    fireEvent.pointerUp(viewport(), { pointerId: 1, clientX: 300, clientY: 100, isPrimary: true });
    expect(screen.queryByTestId('evidence-draft')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm region' })).not.toBeInTheDocument();
    expect(screen.getAllByText('The rectangle is too small. Draw it around the whole entry.').length).toBeGreaterThan(0);
  });
});

describe('EvidenceImageViewer: language switch', () => {
  it('keeps the current page, zoom and locate box when the language changes', async () => {
    const l = { active: true, onConfirm: vi.fn(), onCancel: vi.fn() };
    render(<Harness locate={l} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    viewport().focus();
    key('Enter');
    key('ArrowRight');
    const transform = stage().style.transform;
    const draftX = screen.getByTestId('evidence-draft').getAttribute('x');

    await act(async () => {
      await i18n.changeLanguage('de-CH');
    });

    expect(screen.getByText('Seite 2 von 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vergrössern' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bereich bestätigen' })).toBeInTheDocument();
    expect(screen.getByText('Manuell markieren')).toBeInTheDocument();
    expect(zoomOf()).toBe(1.563);
    expect(stage().style.transform).toBe(transform);
    expect(screen.getByTestId('evidence-draft').getAttribute('x')).toBe(draftX);

    await act(async () => {
      await i18n.changeLanguage('fr-CH');
    });
    expect(screen.getByText('Page 2 sur 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agrandir' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('group', { name: 'Image de la page' }), { key: 'Enter' });
    expect(l.onConfirm).toHaveBeenCalledWith({ x: 0.41, y: 0.46, width: 0.2, height: 0.08 });
  });
});
