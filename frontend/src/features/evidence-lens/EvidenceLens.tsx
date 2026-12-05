import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Crosshair, MapPin, Undo2 } from 'lucide-react';
import { DemoBadge, StatusBadge } from '../../components/ui';
import type { BookletNote, RecordDraft } from '../assessment/model';
import { useBookletImages } from '../booklet/imageStore';
import { DemoLoader } from './DemoLoader';
import { useEvidenceLens } from './EvidenceStore';
import type { EvidenceField, RecordEvidence } from './model';
import { buildOverlays, noteKey, precisionFor, restingTone, type OverlayInput } from './presentation';
import { RecordEvidencePanel } from './RecordEvidencePanel';
import { EvidenceImageViewer, type ViewerPage } from './viewer/EvidenceImageViewer';

export interface EvidenceLensProps {
  /** The entries of the review table, in table order. */
  records: readonly RecordDraft[];
  notes: readonly BookletNote[];
  assessmentDate: string;
  describe(r: RecordDraft): string;
  canConfirm(r: RecordDraft): boolean;
  onConfirm(r: RecordDraft): void;
  onToggleExcluded(r: RecordDraft): void;
  onSave(id: string, next: RecordDraft): void;
  onSetStatus(id: string, status: 'unreadable' | 'information_missing'): void;
  /** The review table and everything below it. */
  children: ReactNode;
}

/** Evidence of a booklet note: labelled demo evidence if registered, else only its page (the reader gives no box). */
function noteEvidence(note: BookletNote, registered: RecordEvidence | null, imageForPage: (p: number | null) => string | null): RecordEvidence {
  if (registered) return registered;
  const imageId = imageForPage(note.source_page);
  return {
    recordId: noteKey(note),
    imageId,
    pageIndex: note.source_page,
    fields: [],
    recordRegions: [],
    recordCandidates: [],
    unusable: imageId ? 'none_supplied' : 'image_missing',
    demo: note.extraction_source === 'demo',
  };
}

/**
 * Smart evidence lens around the review table: the original booklet image (left on wide screens, on top on narrow
 * ones) with the selected entry's region highlighted, and the selected entry's values and review actions next to
 * the table. Works only with what the reader supplied, labelled demo evidence and the pharmacist's own marks; when
 * nothing reliable is known it says so and offers "Locate manually" instead of guessing.
 */
export function EvidenceLens({
  records,
  notes,
  assessmentDate,
  describe,
  canConfirm,
  onConfirm,
  onToggleExcluded,
  onSave,
  onSetStatus,
  children,
}: EvidenceLensProps) {
  const { t } = useTranslation();
  const images = useBookletImages();
  const lens = useEvidenceLens();
  const viewerRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState('');

  const imageForPage = (page: number | null) => (page === null ? null : images.images.find((i) => i.page === page)?.id ?? null);

  const pages: ViewerPage[] = images.images.map((img) => ({
    imageId: img.id,
    page: img.page,
    url: img.url,
    alt: t('records.image.alt', { page: img.page }),
  }));

  const evidenceById = new Map<string, RecordEvidence>(records.map((r) => [r.temporary_record_id, lens.evidenceFor(r)]));
  const pageNotes = notes.filter((n) => n.source_page !== null && imageForPage(n.source_page) !== null);
  const noteEvidenceById = new Map(pageNotes.map((n) => [noteKey(n), noteEvidence(n, lens.demoEvidence(noteKey(n)), imageForPage)]));

  const selection = lens.selection;
  const selectedRecord = selection ? records.find((r) => r.temporary_record_id === selection.recordId) ?? null : null;
  const selectedNote = selection ? pageNotes.find((n) => noteKey(n) === selection.recordId) ?? null : null;

  const fieldLabel = (f: EvidenceField) => t(`evidenceLens.field.${f}`);
  const inputs: OverlayInput[] = [
    ...records.map((r) => ({
      id: r.temporary_record_id,
      label: describe(r),
      evidence: evidenceById.get(r.temporary_record_id)!,
      restingTone: restingTone(r),
      manual: (target: Parameters<typeof lens.manualFor>[1]) => lens.manualFor(r.temporary_record_id, target),
    })),
    ...pageNotes.map((n) => ({
      id: noteKey(n),
      label: n.text,
      evidence: noteEvidenceById.get(noteKey(n))!,
      restingTone: n.kind === 'allergy' ? ('safety' as const) : ('neutral' as const),
      // An allergy note keeps the safety tone when selected: the need for clarification matters more.
      selectedTone: n.kind === 'allergy' ? ('safety' as const) : undefined,
      manual: (target: Parameters<typeof lens.manualFor>[1]) => lens.manualFor(noteKey(n), target),
    })),
  ];

  const fallbackImage = images.images[0]?.id ?? null;
  const overlayLabels = {
    field: fieldLabel,
    origin: (r: { origin: string }) => t(`evidenceLens.origin.${r.origin}`),
    candidate: t('evidenceLens.candidate'),
  };
  // First pass: where the selection is (its page and the box to focus); second pass: what to draw on the shown page.
  const { focus, focusImageId } = buildOverlays(inputs, selection, lens.showAll, null, overlayLabels);
  const currentImageId = lens.currentImageId ?? focusImageId ?? fallbackImage;
  const { overlays } = buildOverlays(inputs, selection, lens.showAll, currentImageId, overlayLabels);

  // An explicit "show in booklet" moves the viewer to the entry's page and, on narrow screens, into view.
  const lastSerial = useRef(lens.focusSerial);
  useEffect(() => {
    if (lens.focusSerial === lastSerial.current) return;
    lastSerial.current = lens.focusSerial;
    if (focusImageId) lens.setCurrentImageId(focusImageId);
    const el = viewerRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.top > window.innerHeight * 0.5) el.scrollIntoView({ block: 'start' });
    }
    if (selectedRecord) setAnnouncement(t('evidenceLens.announce.selected', { record: describe(selectedRecord) }));
    else if (selectedNote) setAnnouncement(t('evidenceLens.announce.selected', { record: selectedNote.text }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per explicit selection
  }, [lens.focusSerial]);

  // Also without images: an entry whose page was removed must still say that its evidence is gone.
  // Starting "Locate manually" from the entry panel brings the image into view: the rectangle is drawn there.
  const locatingKey = lens.locating ? `${lens.locating.recordId}:${lens.locating.target}` : null;
  useEffect(() => {
    const el = viewerRef.current;
    if (!locatingKey || !el || typeof el.scrollIntoView !== 'function') return;
    const rect = el.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) el.scrollIntoView({ block: 'start' });
  }, [locatingKey]);

  const hasLens = images.images.length > 0 || records.some((r) => r.meta.origin === 'extracted' && r.meta.image_id !== null);
  // The viewer applies the focus once the focus page is shown (it waits for focusImageId).
  const focusKey = focus ? `${lens.focusSerial}` : null;
  const locating = lens.locating;
  const locateTarget = locating
    ? locating.target === 'record'
      ? t('evidenceLens.target.record')
      : t(`evidenceLens.field.${locating.target}`)
    : '';

  if (!hasLens) {
    return (
      <div className="space-y-3">
        {children}
        <DemoLoader />
      </div>
    );
  }

  return (
    <div className="@container space-y-3">
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="grid gap-4 @3xl:grid-cols-[minmax(0,11fr)_minmax(0,10fr)] @3xl:items-start">
        <div ref={viewerRef} className="min-w-0 space-y-2 @3xl:sticky @3xl:top-2" aria-label={t('evidenceLens.title')} role="region">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-ink">{t('evidenceLens.title')}</h3>
            <label className="inline-flex min-h-11 items-center gap-2 text-[15px] text-ink">
              <input
                type="checkbox"
                className="size-5 accent-primary"
                checked={lens.showAll}
                onChange={(e) => lens.setShowAll(e.target.checked)}
              />
              {t('evidenceLens.showAll')}
            </label>
          </div>
          {locating && (
            <p className="rounded-sm border border-line bg-page px-3 py-2 text-[15px] leading-snug text-ink">
              {t('evidenceLens.locatingHint', { target: locateTarget })} {t('evidenceLens.manualHint')}
            </p>
          )}
          <EvidenceImageViewer
            pages={pages}
            currentImageId={currentImageId}
            onPageChange={(id) => lens.setCurrentImageId(id)}
            overlays={overlays}
            focusKey={focusKey}
            focusBox={focus}
            focusImageId={focusImageId}
            locate={
              locating
                ? {
                    active: true,
                    onConfirm: (box) => {
                      lens.confirmLocate(box);
                      setAnnouncement(t('evidenceLens.announce.marked'));
                    },
                    onCancel: () => lens.cancelLocate(),
                  }
                : null
            }
            missingMessage={<p className="text-ink">{t('evidenceLens.unusable.image_missing')}</p>}
          />
          {!selection && <p className="text-[15px] text-ink-muted">{t('evidenceLens.viewerEmpty')}</p>}
          {pageNotes.length > 0 && (
            <div className="rounded-sm border border-line bg-surface p-3">
              <h4 className="font-semibold text-ink">{t('evidenceLens.notes')}</h4>
              <ul className="mt-1.5 space-y-2">
                {pageNotes.map((n) => {
                  const k = noteKey(n);
                  const ev = noteEvidenceById.get(k)!;
                  const mark = lens.manualFor(k, 'record');
                  const field = n.kind === 'allergy' ? 'allergy' : 'medical_note';
                  const precision = precisionFor(ev, field, lens.manualFor(k, field), mark);
                  const imageId = ev.imageId;
                  return (
                    <li key={n.id} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <q className="text-ink [overflow-wrap:anywhere]">{n.text}</q>
                        <span className="text-[15px] text-ink-muted">
                          {t(`evidenceLens.noteKind.${n.kind}`)} · {t('records.page', { page: n.source_page })}
                        </span>
                        {n.extraction_source === 'demo' && <DemoBadge label={t('evidenceLens.demo.badge')} />}
                      </div>
                      <StatusBadge tone={precision === 'page' || precision === 'unavailable' ? 'warning' : 'info'}>
                        {t(`evidenceLens.precision.${precision}`)}
                      </StatusBadge>
                      <div className="flex flex-wrap gap-1.5">
                        <NoteButton icon={<MapPin aria-hidden="true" className="size-4" />} onClick={() => lens.select(k, field)}>
                          {t('evidenceLens.showInBooklet')}
                        </NoteButton>
                        {imageId && n.source_page !== null && (
                          <NoteButton
                            icon={<Crosshair aria-hidden="true" className="size-4" />}
                            onClick={() => lens.startLocate(k, 'record', imageId, n.source_page!)}
                          >
                            {mark ? t('evidenceLens.replaceMark') : t('evidenceLens.locate')}
                          </NoteButton>
                        )}
                        {mark && (
                          <NoteButton icon={<Undo2 aria-hidden="true" className="size-4" />} onClick={() => lens.removeManual(k, 'record')}>
                            {t('evidenceLens.removeMark')}
                          </NoteButton>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
        <div className="min-w-0 space-y-3">
          {selectedRecord && (
            <RecordEvidencePanel
              key={selectedRecord.temporary_record_id}
              record={selectedRecord}
              evidence={evidenceById.get(selectedRecord.temporary_record_id)!}
              label={describe(selectedRecord)}
              assessmentDate={assessmentDate}
              canConfirm={canConfirm(selectedRecord)}
              onConfirmEntry={() => onConfirm(selectedRecord)}
              onToggleExcluded={() => onToggleExcluded(selectedRecord)}
              onSave={(next) => onSave(selectedRecord.temporary_record_id, next)}
              onCoreStatus={(status) => onSetStatus(selectedRecord.temporary_record_id, status)}
              onClose={() => lens.clearSelection()}
            />
          )}
          {children}
        </div>
      </div>
      <DemoLoader />
    </div>
  );
}

function NoteButton({ icon, children, onClick }: { icon: ReactNode; children: ReactNode; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-sm border border-line bg-surface px-2.5 text-[15px] font-semibold text-ink hover:bg-page focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      {icon}
      {children}
    </button>
  );
}
