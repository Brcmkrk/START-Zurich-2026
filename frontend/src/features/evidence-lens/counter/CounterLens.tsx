import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BookletCrop } from '../../../types/api';
import type { BookletImage } from '../../counter/model';
import { checkNormalizedBox } from '../lib/geometry';
import { readExifOrientation, type ExifOrientation } from '../lib/orientation';
import type { BoundingBox, OverlayRegion } from '../model';
import { EvidenceImageViewer, type ViewerPage } from '../viewer';

/**
 * The evidence lens in the counter's booklet step: the scans of the case (upright, exactly as the reader got them) and
 * the pharmacist's marks, in memory for this case only. Object URLs are made here and revoked when a scan leaves the
 * case ("Neuer Fall") or the counter unmounts. Nothing is stored, logged or sent.
 */

/** What "Show in booklet" opens: one booklet entry, the page it was read from and the reader's row box as sent. */
export interface LensTarget {
  /** Stable per entry within the case (a dose key, a check entry id, an unread entry's index). */
  key: string;
  page: number;
  crop: BookletCrop | null | undefined;
  /**
   * The half of the photo the reader cut and read the entry from (contract photo_half), as fractions of the photo as
   * sent; absent when the reader read the photo whole or a model chose the side. A page region, never a row box.
   */
  half?: BookletCrop | null;
  /**
   * The table row that holds the entry (contract row_outline): four corners [x, y] as fractions of the photo, following
   * the ruling lines; crop is its bounds. Drawn in place of the crop rectangle when every corner lies on the image.
   */
  outline?: readonly (readonly [number, number])[] | null;
  /** The entry as the pharmacist knows it, e.g. "Boostrix · 04.06.2019". */
  label: string;
}

interface Mark {
  imageId: string;
  box: BoundingBox;
}

interface CounterLens {
  pages: readonly ViewerPage[];
  pageOf(page: number): ViewerPage | undefined;
  /**
   * EXIF orientation of a page's scan as stored (null while unknown or unreadable). 1 means the browser draws the
   * stored pixels as they are, the same pixels the reader cut: only then is a half drawn.
   */
  orientationOf(page: number): ExifOrientation | null;
  markOf(key: string): Mark | undefined;
  setMark(key: string, mark: Mark | null): void;
}

const Ctx = createContext<CounterLens | null>(null);

/** The lens of the current counter case, or null outside the counter (then the lens renders nothing). */
export function useCounterLens(): CounterLens | null {
  return useContext(Ctx);
}

const imageIdOf = (page: number) => `counter-page-${page}`;

export function CounterLensProvider({ images, children }: { images: readonly BookletImage[]; children: ReactNode }) {
  const { t } = useTranslation();
  // one object URL per scan File, made once and revoked when the File leaves the case
  const urls = useRef(new Map<File, string>());
  const pages = useMemo<ViewerPage[]>(() => {
    // without object URLs (an old browser, a test DOM) there is nothing to show, and the lens stays hidden
    if (typeof URL.createObjectURL !== 'function') return [];
    return images.map((img) => {
      let url = urls.current.get(img.file);
      if (!url) {
        url = URL.createObjectURL(img.file);
        urls.current.set(img.file, url);
      }
      return { imageId: imageIdOf(img.page), page: img.page, url, alt: t('records.image.alt', { page: img.page }) };
    });
  }, [images, t]);
  useEffect(() => {
    const keep = new Set(images.map((i) => i.file));
    for (const [file, url] of urls.current) {
      if (!keep.has(file)) {
        URL.revokeObjectURL?.(url);
        urls.current.delete(file);
      }
    }
  }, [images]);
  useEffect(() => {
    const map = urls.current;
    return () => {
      for (const url of map.values()) URL.revokeObjectURL?.(url);
      map.clear();
    };
  }, []);

  // the orientation of each scan as stored, read once per File (a scan sent upright reads 1); a scan that leaves the
  // case leaves the map too, so no File outlives its case here
  const [orientations, setOrientations] = useState<ReadonlyMap<File, ExifOrientation | null>>(new Map());
  const asked = useRef(new Set<File>());
  useEffect(() => {
    const keep = new Set(images.map((i) => i.file));
    for (const f of asked.current) if (!keep.has(f)) asked.current.delete(f);
    setOrientations((m) => ([...m.keys()].every((f) => keep.has(f)) ? m : new Map([...m].filter(([f]) => keep.has(f)))));
    for (const img of images) {
      if (asked.current.has(img.file)) continue;
      asked.current.add(img.file);
      void readExifOrientation(img.file).then((o) => {
        if (asked.current.has(img.file)) setOrientations((m) => new Map(m).set(img.file, o));
      });
    }
  }, [images]);

  const [marks, setMarks] = useState<Record<string, Mark>>({});
  // a new case (no scans) forgets the marks of the last one
  useEffect(() => {
    if (images.length === 0) setMarks((m) => (Object.keys(m).length ? {} : m));
  }, [images.length]);

  const setMark = useCallback((key: string, mark: Mark | null) => {
    setMarks((m) => {
      const next = { ...m };
      if (mark) next[key] = mark;
      else delete next[key];
      return next;
    });
  }, []);

  const value = useMemo<CounterLens>(
    () => ({
      pages,
      pageOf: (page) => pages.find((p) => p.page === page),
      orientationOf: (page) => {
        const img = images.find((i) => i.page === page);
        return (img && orientations.get(img.file)) ?? null;
      },
      markOf: (key) => {
        const m = marks[key];
        // a mark on a page that left the case is not shown
        return m && pages.some((p) => p.imageId === m.imageId) ? m : undefined;
      },
      setMark,
    }),
    [pages, images, orientations, marks, setMark],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

type Location =
  | { kind: 'manual'; box: BoundingBox; imageId: string }
  | { kind: 'reader'; box: BoundingBox }
  | { kind: 'half'; box: BoundingBox }
  | { kind: 'none' }
  | { kind: 'invalid' };

/** The reader's row box as the lens may use it: zeros or absent = none; outside the image = invalid (never repaired). */
export function readerLocation(crop: BookletCrop | null | undefined): Location {
  if (!crop || (crop.x === 0 && crop.y === 0 && crop.w === 0 && crop.h === 0)) return { kind: 'none' };
  const check = checkNormalizedBox({ x: crop.x, y: crop.y, width: crop.w, height: crop.h });
  return check.ok ? { kind: 'reader', box: check.box } : { kind: 'invalid' };
}

/** The row outline as the lens may draw it: four finite corners on the image, else null (the crop rectangle is drawn). */
export function rowOutline(
  outline: readonly (readonly [number, number])[] | null | undefined,
): readonly (readonly [number, number])[] | null {
  if (!outline || outline.length !== 4) return null;
  const ok = outline.every((p) => p.length === 2 && p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
  return ok ? outline : null;
}

/**
 * Where the entry is when the reader gave no row box: the half of the photo it cut and read the entry from. Only for a
 * scan the browser draws exactly as stored (orientation 1), so the half the reader cut is the half on screen; a turned
 * or unreadable scan gets no half. A region outside the image is never repaired.
 */
export function halfLocation(
  half: BookletCrop | null | undefined,
  orientation: ExifOrientation | null,
): Extract<Location, { kind: 'half' }> | null {
  if (!half || orientation !== 1) return null;
  const check = checkNormalizedBox({ x: half.x, y: half.y, width: half.w, height: half.h });
  return check.ok ? { kind: 'half', box: check.box } : null;
}

/** "Im Impfausweis anzeigen" for one entry; renders nothing when the case has no scan of that page. */
export function ShowInBookletButton({
  target,
  onShow,
  className = 'cx-link',
}: {
  target: LensTarget;
  onShow(target: LensTarget): void;
  className?: string;
}) {
  const { t } = useTranslation();
  const lens = useCounterLens();
  if (!lens?.pageOf(target.page)) return null;
  return (
    <button
      type="button"
      className={className}
      aria-label={t('evidenceLens.showInBookletLabel', { record: target.label })}
      onClick={() => onShow(target)}
    >
      {t('evidenceLens.showInBooklet')}
    </button>
  );
}

/**
 * The page an entry was read from, with the reader's row box when it gave a usable one, the pharmacist's mark, or the
 * honest reason there is no box. "Manuell markieren" draws a rectangle; a mark never confirms a value. With `pagesOnly`
 * it shows the case's scans without an entry (the booklet step, before the question): no location line, no marking.
 */
export function CounterLensViewer({
  target,
  compact = false,
  pagesOnly = false,
  onClose,
  scrollIntoView = false,
}: {
  target: LensTarget;
  compact?: boolean;
  pagesOnly?: boolean;
  onClose?: () => void;
  scrollIntoView?: boolean;
}) {
  const { t } = useTranslation();
  const lens = useCounterLens();
  const headingId = useId();
  const root = useRef<HTMLElement>(null);
  const targetPage = lens?.pageOf(target.page);
  const [currentImageId, setCurrentImageId] = useState<string | null>(targetPage?.imageId ?? null);
  const [locating, setLocating] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  // another entry opens on its own page, with no drawing left over from the last one
  useEffect(() => {
    setCurrentImageId(lens?.pageOf(target.page)?.imageId ?? null);
    setLocating(false);
  }, [target.key, target.page, lens]);
  useEffect(() => {
    if (scrollIntoView) root.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [scrollIntoView, target.key]);
  useEffect(() => {
    if (locating) root.current?.scrollIntoView?.({ block: 'nearest' });
  }, [locating]);

  if (!lens || lens.pages.length === 0) return null;
  const mark = pagesOnly ? undefined : lens.markOf(target.key);
  const reader: Location = readerLocation(target.crop);
  const loc: Location = mark
    ? { kind: 'manual', box: mark.box, imageId: mark.imageId }
    : pagesOnly
      ? { kind: 'none' }
      : reader.kind === 'none'
        ? (halfLocation(target.half, lens.orientationOf(target.page)) ?? reader)
        : reader;
  const imageId = targetPage?.imageId ?? null;
  const overlays: OverlayRegion[] = [];
  let focus: BoundingBox | null = null;
  let focusImageId: string | null = null;
  if (loc.kind === 'half' && imageId) {
    overlays.push({
      region: {
        id: `${target.key}:half`,
        imageId,
        pageIndex: target.page,
        coordinateSpace: 'normalized',
        boundingBox: loc.box,
        origin: 'reader',
      },
      tone: 'selected',
      label: t('evidenceLens.precision.half'),
      dimOutside: true,
    });
    focus = loc.box;
    focusImageId = imageId;
  } else if (loc.kind === 'manual' || (loc.kind === 'reader' && imageId)) {
    const onImage = loc.kind === 'manual' ? loc.imageId : imageId!;
    // the row itself, between its two ruling lines, with the rest of the page dimmed so the eye lands on it
    const row = loc.kind === 'reader' ? rowOutline(target.outline) : null;
    overlays.push({
      region: {
        id: `${target.key}:${loc.kind}`,
        imageId: onImage,
        pageIndex: target.page,
        coordinateSpace: 'normalized',
        boundingBox: loc.box,
        ...(row ? { polygon: row } : {}),
        origin: loc.kind === 'manual' ? 'manual' : 'reader',
      },
      tone: 'selected',
      label: loc.kind === 'manual' ? t('evidenceLens.precision.manual') : t('evidenceLens.origin.reader'),
      ...(row ? { dimOutside: true } : {}),
    });
    focus = loc.box;
    focusImageId = onImage;
  }

  const status = !targetPage
    ? t('evidenceLens.unusable.image_missing')
    : loc.kind === 'manual'
      ? `${t('evidenceLens.precision.manual')}. ${t('evidenceLens.manualHint')}`
      : loc.kind === 'reader'
        ? `${t('evidenceLens.precision.record')} (${t('evidenceLens.origin.reader')}).`
        : loc.kind === 'half'
          ? `${t('evidenceLens.precision.half')}. ${t('evidenceLens.halfHint')}`
        : `${t('evidenceLens.precision.page')}. ${t(`evidenceLens.unusable.${loc.kind === 'none' ? 'none_supplied' : 'invalid'}`)}`;

  return (
    <section
      ref={root}
      className={`cx-lens${compact ? ' cx-lens--compact' : ''}`}
      aria-labelledby={headingId}
      data-testid="counter-lens"
      data-location={pagesOnly ? 'pages' : !targetPage ? 'missing' : loc.kind}
    >
      <div className="cx-lens-head">
        <h3 id={headingId} className="cx-lens-h">
          {t('evidenceLens.title')}: {target.label}
          {pagesOnly ? null : <span className="cx-lens-page"> · {t('evidenceLens.page', { page: target.page })}</span>}
        </h3>
        {onClose ? (
          <button type="button" className="cx-link" onClick={onClose}>
            {t('evidenceLens.close')}
          </button>
        ) : null}
      </div>
      {pagesOnly ? null : <p className="cx-lens-status">{status}</p>}
      {locating ? (
        <p className="cx-lens-status">
          {t('evidenceLens.locatingHint', { target: t('evidenceLens.target.record') })} {t('evidenceLens.manualHint')}
        </p>
      ) : null}
      <EvidenceImageViewer
        className={compact ? 'cx-lens-viewer cx-lens-viewer--compact' : 'cx-lens-viewer'}
        pages={lens.pages}
        currentImageId={currentImageId}
        onPageChange={setCurrentImageId}
        overlays={overlays}
        focusKey={focus ? `${target.key}:${loc.kind}` : null}
        focusBox={focus}
        focusImageId={focusImageId}
        locate={
          locating
            ? {
                active: true,
                onConfirm: (box) => {
                  if (currentImageId) lens.setMark(target.key, { imageId: currentImageId, box });
                  setLocating(false);
                  setAnnouncement(t('evidenceLens.announce.marked'));
                },
                onCancel: () => setLocating(false),
              }
            : null
        }
        missingMessage={t('evidenceLens.unusable.image_missing')}
      />
      {targetPage && !locating && !pagesOnly ? (
        <div className="cx-lens-actions">
          <button type="button" className="cx-link" onClick={() => setLocating(true)}>
            {mark ? t('evidenceLens.replaceMark') : t('evidenceLens.locate')}
          </button>
          {mark ? (
            <button type="button" className="cx-link" onClick={() => lens.setMark(target.key, null)}>
              {t('evidenceLens.removeMark')}
            </button>
          ) : null}
        </div>
      ) : null}
      <p className="cx-visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
    </section>
  );
}
