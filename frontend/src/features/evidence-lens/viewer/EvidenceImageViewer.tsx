import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Crosshair,
  Maximize2,
  Minimize2,
  RotateCw,
  Scan,
  ShieldExclamationPoint,
  Square,
  TriangleExclamationPoint,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, cx } from '../../../components/ui';
import type { BoundingBox, OverlayRegion, OverlayTone } from '../model';
import {
  BOX_BIG_STEP,
  BOX_STEP,
  boxFromPoints,
  clampToImage,
  defaultBox,
  isTooSmall,
  moveBox,
  resizeBox,
  tidyBox,
} from './locateBox';
import {
  clampView,
  clientToImage,
  fit,
  focusOn,
  layout,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  rotateView,
  zoomAt,
  zoomBy,
  type Point,
  type Size,
  type ViewFrame,
  type ViewState,
} from './viewTransform';

export interface ViewerPage {
  imageId: string;
  page: number;
  url: string;
  alt: string;
  naturalSize?: { width: number; height: number };
}

export interface EvidenceImageViewerProps {
  pages: readonly ViewerPage[];
  currentImageId: string | null;
  onPageChange(imageId: string): void;
  /** Regions to draw; only those whose region.imageId equals currentImageId are drawn. */
  overlays: readonly OverlayRegion[];
  /** When focusKey changes (and focusBox is set), the view moves to focusBox; same key = no jump (user zoom kept). */
  focusKey: string | null;
  focusBox: BoundingBox | null;
  /**
   * Optional: the image focusBox belongs to. When set and different from currentImageId, the focus is applied only
   * once that page is shown. Null or absent: the box belongs to the current page.
   */
  focusImageId?: string | null;
  /** Manual localisation: while active, the pharmacist draws one rectangle; nothing else is changed. */
  locate: { active: boolean; onConfirm(box: BoundingBox): void; onCancel(): void } | null;
  /** Shown instead of the image when currentImageId has no page (e.g. image removed): an honest message. */
  missingMessage?: ReactNode;
  className?: string;
}

/** Used until the viewport can be measured (and in environments without layout). */
const DEFAULT_VIEWPORT: Size = { width: 800, height: 560 };
const ZOOM_STEP = 1.25;
const KEY_PAN_PX = 48;
const DRAFT_COLOR = '#1455c3';

/** Outline colours per tone. The tone describes the evidence, never medical eligibility. */
export const TONE_COLORS: Record<OverlayTone, string> = {
  selected: '#c2410c',
  confirmed: '#15803d',
  unclear: '#a16207',
  safety: '#b91c1c',
  neutral: '#475569',
};

const TONE_ICONS: Record<OverlayTone, LucideIcon> = {
  selected: Crosshair,
  confirmed: CircleCheck,
  unclear: TriangleExclamationPoint,
  safety: ShieldExclamationPoint,
  neutral: Square,
};

type Expanded = 'none' | 'fullscreen' | 'fallback';
type Notice = 'active' | 'placed' | 'tooSmall' | 'confirmed' | 'ended';

function validSize(size: { width: number; height: number } | undefined): size is Size {
  return !!size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

function validBox(box: BoundingBox): boolean {
  return [box.x, box.y, box.width, box.height].every(Number.isFinite) && box.width > 0 && box.height > 0;
}

/** Pointer position in viewport space (the padding box the image wrapper is positioned in). */
function localPoint(el: HTMLElement, e: { clientX: number; clientY: number }): Point {
  const r = el.getBoundingClientRect();
  return { x: e.clientX - r.left - el.clientLeft, y: e.clientY - r.top - el.clientTop };
}

function capturePointer(el: HTMLElement, pointerId: number) {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // Pointer capture is a convenience; dragging still works inside the viewport without it.
  }
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function ToolButton({
  label,
  onClick,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  // aria-disabled instead of disabled: the button keeps keyboard focus when it reaches a limit.
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onClick();
      }}
      className={cx(
        'inline-flex size-11 shrink-0 items-center justify-center rounded-sm border border-line bg-surface text-ink transition-colors',
        disabled ? 'cursor-not-allowed opacity-50' : 'hover:border-line-strong hover:bg-primary-soft',
      )}
    >
      {children}
    </button>
  );
}

function OverlayShape({ overlay, width, height }: { overlay: OverlayRegion; width: number; height: number }) {
  const { region, tone, label, candidate, dimOutside } = overlay;
  const color = TONE_COLORS[tone];
  const paint = {
    fill: color,
    fillOpacity: dimOutside ? 0 : 0.1,
    stroke: color,
    strokeWidth: tone === 'selected' ? 3 : 2,
    strokeDasharray: candidate ? '6 4' : undefined,
    vectorEffect: 'non-scaling-stroke',
    style: { pointerEvents: 'visiblePainted' as const },
  };
  const title = <title>{label}</title>;
  if (region.polygon && region.polygon.length >= 3) {
    const corners = region.polygon.map(([x, y]) => [x * width, y * height] as const);
    const shape = (
      <polygon
        data-testid="evidence-overlay"
        data-region-id={region.id}
        data-tone={tone}
        data-dim-outside={dimOutside ? 'true' : undefined}
        points={corners.map(([x, y]) => `${x},${y}`).join(' ')}
        {...paint}
      >
        {title}
      </polygon>
    );
    if (!dimOutside) return shape;
    const inside = `M${corners.map(([x, y]) => `${x} ${y}`).join('L')}Z`;
    return (
      <g>
        <path data-testid="evidence-overlay-dim" d={`M0 0H${width}V${height}H0Z ${inside}`} fillRule="evenodd" fill="#0f172a" fillOpacity={0.28} />
        {shape}
      </g>
    );
  }
  const b = region.boundingBox;
  const [x, y, w, h] = [b.x * width, b.y * height, b.width * width, b.height * height];
  const rect = (
    <rect
      data-testid="evidence-overlay"
      data-region-id={region.id}
      data-tone={tone}
      data-dim-outside={dimOutside ? 'true' : undefined}
      x={x}
      y={y}
      width={w}
      height={h}
      {...paint}
    >
      {title}
    </rect>
  );
  if (!dimOutside) return rect;
  // the whole image minus the region (even-odd), lightly tinted: the eye goes to the part that is left clear
  const outside = `M0 0H${width}V${height}H0Z M${x} ${y}h${w}v${h}h${-w}Z`;
  return (
    <g>
      <path data-testid="evidence-overlay-dim" d={outside} fillRule="evenodd" fill="#0f172a" fillOpacity={0.28} />
      {rect}
    </g>
  );
}

/**
 * The booklet page an extracted fact was read from, with the regions that show it. The image and every overlay share
 * one CSS transform (from `viewTransform.layout`), so zoom, pan, rotation, resizing and the expanded view can never
 * move them apart. Only in-memory image URLs are shown; nothing is fetched or stored.
 */
export function EvidenceImageViewer({
  pages,
  currentImageId,
  onPageChange,
  overlays,
  focusKey,
  focusBox,
  focusImageId,
  locate,
  missingMessage,
  className,
}: EvidenceImageViewerProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageLabelId = useId();
  const hintId = useId();
  const locateHintId = useId();
  const legendId = useId();

  const [viewport, setViewport] = useState<Size | null>(null);
  const [loadedSizes, setLoadedSizes] = useState<Readonly<Record<string, Size>>>({});
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [view, setView] = useState<ViewState | null>(null);
  const [settledPage, setSettledPage] = useState<string | null>(null);
  const [gesture, setGesture] = useState(false);
  const [expanded, setExpanded] = useState<Expanded>('none');
  const [draft, setDraftState] = useState<BoundingBox | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [tooSmall, setTooSmall] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const draftRef = useRef<BoundingBox | null>(null);
  const drawStart = useRef<Point | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const applied = useRef<{ page: string | null; focusKey: string | null }>({ page: null, focusKey: null });
  const latestFrame = useRef<ViewFrame | null>(null);
  const wasLocating = useRef(false);

  const setDraft = (box: BoundingBox | null) => {
    draftRef.current = box;
    setDraftState(box);
  };

  const index = currentImageId === null ? -1 : pages.findIndex((p) => p.imageId === currentImageId);
  const page = index >= 0 ? pages[index] : undefined;
  const pageKey = page ? `${page.imageId}\n${page.url}` : null;
  const failed = page !== undefined && failedUrl === page.url;
  const imageSize = page ? (validSize(page.naturalSize) ? page.naturalSize : loadedSizes[page.url]) : undefined;
  const vp = viewport ?? DEFAULT_VIEWPORT;
  const frame: ViewFrame | null =
    page && imageSize && !failed
      ? { imageW: imageSize.width, imageH: imageSize.height, viewportW: vp.width, viewportH: vp.height }
      : null;
  const current = frame && view ? clampView(view, frame) : null;
  const viewLayout = frame && current ? layout(current, frame) : null;
  const locateOn = Boolean(locate?.active);
  const canDraw = locateOn && viewLayout !== null;
  const drawn = viewLayout
    ? overlays.filter((o) => o.region.imageId === currentImageId && validBox(o.region.boundingBox))
    : [];

  useLayoutEffect(() => {
    latestFrame.current = frame;
  });

  // Viewport size: ResizeObserver where available, else the element's size, else a default.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setViewport((prev) => {
        const next = width > 0 && height > 0 ? { width, height } : (prev ?? DEFAULT_VIEWPORT);
        return prev && prev.width === next.width && prev.height === next.height ? prev : next;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // New page: fit (then focus, if the focus belongs to it). New focus key: focus. Same key: keep the user's view.
  useLayoutEffect(() => {
    if (pageKey === null || !page) {
      applied.current.page = null;
      return;
    }
    if (!frame || viewport === null) return;
    const pageChanged = applied.current.page !== pageKey;
    const focusChanged = applied.current.focusKey !== focusKey;
    if (!pageChanged && !focusChanged) return;
    applied.current = { page: pageKey, focusKey };
    const target =
      focusKey !== null && focusBox !== null && (focusImageId == null || focusImageId === page.imageId) ? focusBox : null;
    setView((prev) => {
      const rotation = prev?.rotation ?? 0;
      if (target) return focusOn(target, frame, rotation);
      if (pageChanged || !prev) return fit(frame.imageW, frame.imageH, rotation);
      return prev;
    });
    if (pageChanged) {
      drawStart.current = null;
      setDrawing(false);
      setDraft(null);
      setTooSmall(false);
    }
    // Deliberately not keyed on the viewport size: a resize keeps the view (it is stored relative to the fit).
  }, [pageKey, frame?.imageW, frame?.imageH, viewport === null, focusKey, focusBox, focusImageId]);

  // The transform transition starts only after the first placement of a page, so a page never "flies in".
  useEffect(() => {
    if (viewLayout && settledPage !== pageKey) setSettledPage(pageKey);
  }, [viewLayout, settledPage, pageKey]);

  // Locate mode switched on or off: start clean and say so.
  useEffect(() => {
    if (locateOn === wasLocating.current) return;
    wasLocating.current = locateOn;
    drawStart.current = null;
    setDrawing(false);
    setDraft(null);
    setTooSmall(false);
    setNotice((prev) => (locateOn ? 'active' : prev === 'confirmed' ? prev : 'ended'));
  }, [locateOn]);

  // Ctrl + wheel (and trackpad pinch, which arrives as ctrl + wheel) zooms at the cursor; a plain wheel scrolls the
  // page. A native listener, because React's wheel listener is passive and cannot prevent the browser zoom.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const f = latestFrame.current;
      if (!e.ctrlKey || !f) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? f.viewportH : 1;
      const factor = Math.min(2, Math.max(0.5, Math.exp(-e.deltaY * unit * 0.01)));
      const anchor = localPoint(el, e);
      setView((v) => (v ? zoomAt(v, factor, anchor, f) : v));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Expanded view: the Fullscreen API when the browser offers it, else a fixed overlay that Escape closes.
  useEffect(() => {
    const root = rootRef.current;
    const onChange = () => {
      setExpanded((prev) =>
        root && document.fullscreenElement === root ? 'fullscreen' : prev === 'fullscreen' ? 'none' : prev,
      );
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (root && document.fullscreenElement === root) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (expanded !== 'fallback') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setExpanded('none');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [expanded]);

  const update = (fn: (v: ViewState, f: ViewFrame) => ViewState) => {
    if (!frame) return;
    setView((v) => (v ? fn(v, frame) : v));
  };
  const zoomIn = () => update((v, f) => zoomBy(v, ZOOM_STEP, f));
  const zoomOut = () => update((v, f) => zoomBy(v, 1 / ZOOM_STEP, f));
  const resetView = () => update((v, f) => fit(f.imageW, f.imageH, v.rotation));
  const rotate = () => update((v, f) => rotateView(v, f));
  const goTo = (i: number) => {
    const target = pages[i];
    if (target && target.imageId !== currentImageId) onPageChange(target.imageId);
  };
  const canPrev = index > 0;
  const canNext = pages.length > 0 && index < pages.length - 1;

  function toggleExpanded() {
    if (expanded === 'fullscreen') {
      void document.exitFullscreen().catch(() => setExpanded('none'));
      return;
    }
    if (expanded === 'fallback') {
      setExpanded('none');
      return;
    }
    const root = rootRef.current;
    if (root && typeof root.requestFullscreen === 'function' && document.fullscreenEnabled) {
      root.requestFullscreen().catch(() => setExpanded('fallback'));
    } else {
      setExpanded('fallback');
    }
  }

  function placeDefaultBox() {
    if (!frame || !current) return;
    setDraft(defaultBox(current.cx / frame.imageW, current.cy / frame.imageH));
    setTooSmall(false);
    setNotice('placed');
  }

  function confirmDraft() {
    const box = draftRef.current;
    if (!box || !locate) return;
    if (isTooSmall(box)) {
      setTooSmall(true);
      setNotice('tooSmall');
      return;
    }
    setTooSmall(false);
    setNotice('confirmed');
    locate.onConfirm(tidyBox(box));
  }

  function redraw() {
    drawStart.current = null;
    setDrawing(false);
    setDraft(null);
    setTooSmall(false);
    viewportRef.current?.focus();
  }

  function cancelLocate() {
    drawStart.current = null;
    setDrawing(false);
    setDraft(null);
    setTooSmall(false);
    locate?.onCancel();
  }

  /** Keyboard alternative to drawing. Returns true when the key was used. */
  function handleLocateKey(e: ReactKeyboardEvent<HTMLDivElement>): boolean {
    if (e.key === 'Escape') {
      cancelLocate();
      return true;
    }
    if (!canDraw) return false;
    if (e.key === 'Enter') {
      if (draftRef.current) confirmDraft();
      else placeDefaultBox();
      return true;
    }
    const box = draftRef.current;
    if (!box) return false;
    const step = e.shiftKey ? BOX_BIG_STEP : BOX_STEP;
    const deltas: Record<string, readonly [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = deltas[e.key];
    if (!delta) return false;
    setTooSmall(false);
    setDraft(e.altKey ? resizeBox(box, delta[0], delta[1]) : moveBox(box, delta[0], delta[1]));
    return true;
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey) return;
    if (locateOn && handleLocateKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.altKey) return;
    switch (e.key) {
      case '+':
      case '=':
        zoomIn();
        break;
      case '-':
      case '_':
        zoomOut();
        break;
      case '0':
        resetView();
        break;
      case 'ArrowLeft':
        update((v, f) => panBy(v, KEY_PAN_PX, 0, f));
        break;
      case 'ArrowRight':
        update((v, f) => panBy(v, -KEY_PAN_PX, 0, f));
        break;
      case 'ArrowUp':
        update((v, f) => panBy(v, 0, KEY_PAN_PX, f));
        break;
      case 'ArrowDown':
        update((v, f) => panBy(v, 0, -KEY_PAN_PX, f));
        break;
      case 'PageUp':
        goTo(index - 1);
        break;
      case 'PageDown':
        goTo(index + 1);
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!frame || !viewLayout) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.currentTarget;
    const p = localPoint(el, e);
    if (locateOn) {
      if (!e.isPrimary) return;
      capturePointer(el, e.pointerId);
      const start = clampToImage(clientToImage(p, viewLayout), frame.imageW, frame.imageH);
      drawStart.current = start;
      setDrawing(true);
      setTooSmall(false);
      setDraft(boxFromPoints(start, start, frame.imageW, frame.imageH));
      return;
    }
    capturePointer(el, e.pointerId);
    pointers.current.set(e.pointerId, p);
    setGesture(true);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!frame || !viewLayout) return;
    const el = e.currentTarget;
    const start = drawStart.current;
    if (start) {
      // Panning is off while drawing, so the layout of the last render is the one on screen.
      const q = clampToImage(clientToImage(localPoint(el, e), viewLayout), frame.imageW, frame.imageH);
      setDraft(boxFromPoints(start, q, frame.imageW, frame.imageH));
      return;
    }
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const p = localPoint(el, e);
    const others = [...pointers.current].filter(([id]) => id !== e.pointerId).map(([, point]) => point);
    pointers.current.set(e.pointerId, p);
    const other = others[0];
    if (others.length === 0) {
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      setView((v) => (v ? panBy(v, dx, dy, frame) : v));
    } else if (others.length === 1 && other) {
      // Pinch: zoom by the change in finger distance at the old midpoint, then follow the midpoint.
      const d0 = distance(prev, other);
      const d1 = distance(p, other);
      const m0 = midpoint(prev, other);
      const m1 = midpoint(p, other);
      setView((v) => {
        if (!v) return v;
        const zoomed = d0 > 0 ? zoomAt(v, d1 / d0, m0, frame) : v;
        return panBy(zoomed, m1.x - m0.x, m1.y - m0.y, frame);
      });
    }
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
    if (drawStart.current) {
      drawStart.current = null;
      setDrawing(false);
      const box = draftRef.current;
      if (box && isTooSmall(box)) {
        setDraft(null);
        setTooSmall(true);
        setNotice('tooSmall');
      } else if (box) {
        setNotice('placed');
      }
      return;
    }
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) setGesture(false);
  }

  const isExpanded = expanded !== 'none';
  const pageLabel = index >= 0 ? t('evidenceViewer.pageOf', { page: index + 1, total: pages.length }) : null;
  const describedBy = [pageLabel ? pageLabelId : null, hintId, locateOn ? locateHintId : null].filter(Boolean).join(' ');
  const zoom = current?.zoom ?? MIN_ZOOM;

  return (
    <div
      ref={rootRef}
      data-expanded={isExpanded ? 'true' : undefined}
      className={cx(
        'flex min-w-0 flex-col gap-2',
        isExpanded && 'h-full w-full bg-surface p-3',
        expanded === 'fallback' && 'fixed inset-0 z-50 overflow-auto',
        className,
      )}
    >
      <div role="group" aria-label={t('evidenceViewer.tools')} className="flex flex-wrap items-center gap-1">
        <ToolButton label={t('evidenceViewer.previousPage')} disabled={!canPrev} onClick={() => goTo(index - 1)}>
          <ChevronLeft aria-hidden="true" className="size-5" />
        </ToolButton>
        {pageLabel && (
          <span id={pageLabelId} className="min-w-24 px-2 text-center text-[15px] tabular-nums text-ink">
            {pageLabel}
          </span>
        )}
        <ToolButton label={t('evidenceViewer.nextPage')} disabled={!canNext} onClick={() => goTo(index + 1)}>
          <ChevronRight aria-hidden="true" className="size-5" />
        </ToolButton>
        <span aria-hidden="true" className="mx-1 h-6 w-px bg-line" />
        <ToolButton label={t('evidenceViewer.zoomOut')} disabled={!viewLayout || zoom <= MIN_ZOOM} onClick={zoomOut}>
          <ZoomOut aria-hidden="true" className="size-5" />
        </ToolButton>
        <ToolButton label={t('evidenceViewer.zoomIn')} disabled={!viewLayout || zoom >= MAX_ZOOM} onClick={zoomIn}>
          <ZoomIn aria-hidden="true" className="size-5" />
        </ToolButton>
        <ToolButton label={t('evidenceViewer.resetView')} disabled={!viewLayout} onClick={resetView}>
          <Scan aria-hidden="true" className="size-5" />
        </ToolButton>
        <ToolButton label={t('evidenceViewer.rotate')} disabled={!viewLayout} onClick={rotate}>
          <RotateCw aria-hidden="true" className="size-5" />
        </ToolButton>
        <span className="flex-1" />
        <ToolButton label={isExpanded ? t('evidenceViewer.leaveExpanded') : t('evidenceViewer.expand')} onClick={toggleExpanded}>
          {isExpanded ? (
            <Minimize2 aria-hidden="true" className="size-5" />
          ) : (
            <Maximize2 aria-hidden="true" className="size-5" />
          )}
        </ToolButton>
      </div>

      <div
        ref={viewportRef}
        role="group"
        tabIndex={0}
        aria-label={t('evidenceViewer.viewerLabel')}
        aria-describedby={describedBy}
        data-testid="evidence-viewport"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        className={cx(
          'relative w-full touch-none select-none overflow-hidden rounded-sm border border-line bg-[#f5f6f7]',
          isExpanded ? 'min-h-0 flex-1' : 'min-h-80 md:min-h-[480px]',
          canDraw ? 'cursor-crosshair' : viewLayout ? (gesture ? 'cursor-grabbing' : 'cursor-grab') : undefined,
        )}
      >
        {!page ? (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="max-w-md">
              <Alert tone="info" live="off">
                {missingMessage ?? t('evidenceViewer.missing')}
              </Alert>
            </div>
          </div>
        ) : failed ? (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="max-w-md">
              <Alert tone="error" live="polite">
                {t('evidenceViewer.imageError')}
              </Alert>
            </div>
          </div>
        ) : (
          <>
            {!viewLayout && (
              <p className="absolute inset-0 flex items-center justify-center p-4 text-[15px] text-ink-muted">
                {t('evidenceViewer.loading')}
              </p>
            )}
            <div
              key={page.url}
              data-testid="evidence-stage"
              data-zoom={current ? String(Math.round(current.zoom * 1000) / 1000) : undefined}
              data-rotation={current ? String(current.rotation) : undefined}
              className={cx(
                'absolute left-0 top-0',
                settledPage === pageKey &&
                  !gesture &&
                  !drawing &&
                  'transition-transform duration-150 ease-out motion-reduce:transition-none',
              )}
              style={{
                width: imageSize?.width,
                height: imageSize?.height,
                transform: viewLayout?.transform,
                transformOrigin: '0 0',
                visibility: viewLayout ? undefined : 'hidden',
              }}
            >
              <img
                src={page.url}
                alt={page.alt}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  const size = { width: img.naturalWidth, height: img.naturalHeight };
                  if (validSize(size)) setLoadedSizes((s) => (s[page.url] ? s : { ...s, [page.url]: size }));
                }}
                onError={() => setFailedUrl(page.url)}
                className="pointer-events-none block max-w-none select-none"
                style={imageSize ? { width: '100%', height: '100%' } : undefined}
              />
              {viewLayout && imageSize && (
                <svg
                  className="pointer-events-none absolute inset-0 overflow-visible"
                  width="100%"
                  height="100%"
                  viewBox={`0 0 ${imageSize.width} ${imageSize.height}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  focusable="false"
                >
                  {drawn.map((o) => (
                    <OverlayShape key={o.region.id} overlay={o} width={imageSize.width} height={imageSize.height} />
                  ))}
                  {locateOn && draft && (
                    <rect
                      data-testid="evidence-draft"
                      x={draft.x * imageSize.width}
                      y={draft.y * imageSize.height}
                      width={draft.width * imageSize.width}
                      height={draft.height * imageSize.height}
                      fill={DRAFT_COLOR}
                      fillOpacity={0.08}
                      stroke={DRAFT_COLOR}
                      strokeWidth={2}
                      strokeDasharray="4 3"
                      vectorEffect="non-scaling-stroke"
                    >
                      <title>{t('evidenceViewer.locate.draft')}</title>
                    </rect>
                  )}
                </svg>
              )}
            </div>
          </>
        )}
      </div>
      <p id={hintId} className="sr-only">
        {t('evidenceViewer.keyboardHint')}
      </p>

      {locateOn && (
        <div className="flex flex-col gap-2 rounded-sm border border-line bg-surface p-3" data-testid="evidence-locate">
          <p className="font-semibold leading-snug text-ink">{t('evidenceViewer.locate.start')}</p>
          <p id={locateHintId} className="text-[15px] leading-snug text-ink-muted">
            {t('evidenceViewer.locate.instructions')} {t('evidenceViewer.locate.keyboard')}
          </p>
          {tooSmall && (
            <p className="flex items-start gap-2 text-[15px] font-semibold leading-snug text-error">
              <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {t('evidenceViewer.locate.tooSmall')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {draft && !drawing && (
              <>
                <Button variant="primary" icon={<Check aria-hidden="true" className="size-5 shrink-0" />} onClick={confirmDraft}>
                  {t('evidenceViewer.locate.confirm')}
                </Button>
                <Button variant="secondary" onClick={redraw}>
                  {t('evidenceViewer.locate.redraw')}
                </Button>
              </>
            )}
            <Button variant="ghost" onClick={cancelLocate}>
              {t('evidenceViewer.locate.cancel')}
            </Button>
          </div>
        </div>
      )}

      {drawn.length > 0 && (
        <div className="min-w-0">
          <p id={legendId} className="text-[15px] font-semibold leading-snug text-ink">
            {t('evidenceViewer.legend')}
          </p>
          <ul aria-labelledby={legendId} data-testid="evidence-legend" className="mt-1 flex flex-col gap-1">
            {drawn.map((o) => {
              const Icon = TONE_ICONS[o.tone];
              const meta = [
                t(`evidenceViewer.tone.${o.tone}`),
                o.candidate ? t('evidenceViewer.candidate') : null,
                o.region.origin === 'manual' ? t('evidenceViewer.origin.manual') : null,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={o.region.id} className="flex items-start gap-2 text-[15px] leading-snug">
                  <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" style={{ color: TONE_COLORS[o.tone] }} />
                  <span className="min-w-0">
                    <span className="text-ink">{o.label}</span> <span className="text-ink-muted">({meta})</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p aria-live="polite" className="sr-only">
        {notice ? t(`evidenceViewer.locate.${notice}`) : ''}
      </p>
    </div>
  );
}
