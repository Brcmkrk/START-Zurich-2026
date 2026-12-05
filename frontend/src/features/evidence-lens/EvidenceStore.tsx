import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { newId } from '../../lib/ids';
import type { RecordDraft } from '../assessment/model';
import { useBookletImages } from '../booklet/imageStore';
import { evidenceFromRecord, type ImageInfo } from './lib/adapters';
import { readExifOrientation, type ExifOrientation } from './lib/orientation';
import type { BoundingBox, EvidenceField, EvidenceRegion, FieldReviewState, RecordEvidence } from './model';

/**
 * Temporary state of the evidence lens for one assessment: which entry (and field) is selected, the regions the
 * pharmacist marked by hand, the per-field review state, and the labelled demo evidence. Memory only: no storage, no
 * URL, no logging. The provider sits inside the assessment page, which remounts empty on "Clear assessment", so
 * everything here goes with it. A manual mark remembers the content hash of its image: when the image is removed or
 * replaced, the mark no longer applies and is dropped (it would point at another image revision).
 */

/** What a manual mark or a selection refers to: one field of an entry, the whole entry, or a booklet note. */
export type LensTarget = EvidenceField | 'record';

export interface LensSelection {
  /** temporary_record_id, or `note:<id>` for a booklet note. */
  recordId: string;
  field: EvidenceField | null;
}

interface ManualMark {
  region: EvidenceRegion;
  imageHash: string;
}

export interface EvidenceLensApi {
  selection: LensSelection | null;
  /** Monotonic counter: changes on every explicit "show in booklet", so the viewer refocuses even on the same entry. */
  focusSerial: number;
  select(recordId: string, field?: EvidenceField | null): void;
  clearSelection(): void;
  /** The page the viewer shows (image id), chosen by the pharmacist or by the selection. */
  currentImageId: string | null;
  setCurrentImageId(id: string | null): void;
  showAll: boolean;
  setShowAll(on: boolean): void;
  locating: { recordId: string; target: LensTarget; imageId: string; pageIndex: number } | null;
  startLocate(recordId: string, target: LensTarget, imageId: string, pageIndex: number): void;
  cancelLocate(): void;
  confirmLocate(box: BoundingBox): void;
  manualFor(recordId: string, target: LensTarget): EvidenceRegion | null;
  removeManual(recordId: string, target: LensTarget): void;
  fieldState(recordId: string, field: EvidenceField): FieldReviewState;
  setFieldState(recordId: string, field: EvidenceField, state: FieldReviewState): void;
  /** Evidence of a record: labelled demo evidence if registered, else what the reader supplied. */
  evidenceFor(record: RecordDraft): RecordEvidence;
  /** Demo evidence for a record or note id (synthetic fixtures only). */
  registerDemoEvidence(id: string, evidence: RecordEvidence): void;
  demoEvidence(id: string): RecordEvidence | null;
  /** true once the synthetic demo page was loaded in this assessment. */
  hasDemo: boolean;
  /** EXIF orientation of an image (null while unknown). */
  orientationOf(imageId: string): ExifOrientation | null;
}

const EvidenceLensContext = createContext<EvidenceLensApi | null>(null);

const key = (recordId: string, target: string) => `${recordId}\u0000${target}`;

export function EvidenceLensProvider({ children }: { children: ReactNode }): JSX.Element {
  const images = useBookletImages();
  const [selection, setSelection] = useState<LensSelection | null>(null);
  const [focusSerial, setFocusSerial] = useState(0);
  const [currentImageId, setCurrentImageId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [locating, setLocating] = useState<EvidenceLensApi['locating']>(null);
  const [manual, setManual] = useState<ReadonlyMap<string, ManualMark>>(new Map());
  const [fieldStates, setFieldStates] = useState<ReadonlyMap<string, FieldReviewState>>(new Map());
  const [demo, setDemo] = useState<ReadonlyMap<string, RecordEvidence>>(new Map());
  // Orientation per image content (id + hash), read locally from the first bytes of the in-memory file.
  const [orientations, setOrientations] = useState<ReadonlyMap<string, ExifOrientation | null>>(new Map());
  const reading = useRef(new Set<string>());

  const hashOf = useCallback((imageId: string) => images.get(imageId)?.hash ?? null, [images]);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    for (const image of images.images) {
      const k = `${image.id}:${image.hash}`;
      if (reading.current.has(k)) continue;
      reading.current.add(k);
      void readExifOrientation(image.file)
        .catch(() => null)
        .then((o) => {
          if (mounted.current) setOrientations((m) => new Map(m).set(k, o));
        });
    }
  }, [images.images]);

  // Drop manual marks whose image was removed or replaced, and leave a page that no longer exists.
  useEffect(() => {
    setManual((m) => {
      let changed = false;
      const next = new Map(m);
      for (const [k, mark] of m) {
        if (hashOf(mark.region.imageId) !== mark.imageHash) {
          next.delete(k);
          changed = true;
        }
      }
      return changed ? next : m;
    });
    setCurrentImageId((id) => (id && !images.get(id) ? null : id));
    setLocating((l) => (l && !images.get(l.imageId) ? null : l));
  }, [images, hashOf]);

  const orientationOf = useCallback(
    (imageId: string): ExifOrientation | null => {
      const image = images.get(imageId);
      if (!image) return null;
      return orientations.get(`${image.id}:${image.hash}`) ?? null;
    },
    [images, orientations],
  );

  const imageInfo = useCallback(
    (imageId: string | null): ImageInfo | undefined => {
      if (!imageId) return undefined;
      const image = images.get(imageId);
      if (!image) return undefined;
      return { id: image.id, page: image.page, orientation: orientationOf(image.id) };
    },
    [images, orientationOf],
  );

  const api = useMemo<EvidenceLensApi>(
    () => ({
      selection,
      focusSerial,
      select: (recordId, field = null) => {
        setSelection({ recordId, field });
        setFocusSerial((n) => n + 1);
      },
      clearSelection: () => setSelection(null),
      currentImageId,
      setCurrentImageId,
      showAll,
      setShowAll,
      locating,
      startLocate: (recordId, target, imageId, pageIndex) => {
        setCurrentImageId(imageId);
        setLocating({ recordId, target, imageId, pageIndex });
      },
      cancelLocate: () => setLocating(null),
      confirmLocate: (box) => {
        if (!locating) return;
        const hash = hashOf(locating.imageId);
        if (hash === null) {
          setLocating(null);
          return;
        }
        const region: EvidenceRegion = {
          id: newId('mark'),
          imageId: locating.imageId,
          pageIndex: locating.pageIndex,
          coordinateSpace: 'normalized',
          boundingBox: { ...box },
          origin: 'manual',
        };
        setManual((m) => new Map(m).set(key(locating.recordId, locating.target), { region, imageHash: hash }));
        setLocating(null);
        setFocusSerial((n) => n + 1);
      },
      manualFor: (recordId, target) => {
        const mark = manual.get(key(recordId, target));
        if (!mark || hashOf(mark.region.imageId) !== mark.imageHash) return null;
        return mark.region;
      },
      removeManual: (recordId, target) =>
        setManual((m) => {
          const next = new Map(m);
          next.delete(key(recordId, target));
          return next;
        }),
      fieldState: (recordId, field) => fieldStates.get(key(recordId, field)) ?? 'unreviewed',
      setFieldState: (recordId, field, state) =>
        setFieldStates((m) => {
          const next = new Map(m);
          if (state === 'unreviewed') next.delete(key(recordId, field));
          else next.set(key(recordId, field), state);
          return next;
        }),
      evidenceFor: (record) => {
        const registered = demo.get(record.temporary_record_id);
        if (registered) {
          // Demo evidence still needs its image: a removed demo page leaves only the honest "image missing" state.
          if (images.get(registered.imageId ?? '')) return registered;
          return {
            ...registered,
            fields: registered.fields.map((f) => ({ ...f, regions: [], candidates: [] })),
            recordRegions: [],
            recordCandidates: [],
            unusable: 'image_missing',
          };
        }
        return evidenceFromRecord(record, imageInfo(record.meta.image_id));
      },
      registerDemoEvidence: (id, evidence) => setDemo((m) => new Map(m).set(id, evidence)),
      demoEvidence: (id) => demo.get(id) ?? null,
      hasDemo: demo.size > 0,
      orientationOf,
    }),
    [selection, focusSerial, currentImageId, showAll, locating, manual, fieldStates, demo, hashOf, images, imageInfo, orientationOf],
  );

  return <EvidenceLensContext.Provider value={api}>{children}</EvidenceLensContext.Provider>;
}

/** The lens state of the current assessment, or null outside a provider. */
export function useEvidenceLensOptional(): EvidenceLensApi | null {
  return useContext(EvidenceLensContext);
}

export function useEvidenceLens(): EvidenceLensApi {
  const api = useContext(EvidenceLensContext);
  if (!api) throw new Error('useEvidenceLens must be used inside EvidenceLensProvider');
  return api;
}

/** Uses the assessment's lens state when there is one, otherwise gives its children their own (tests, isolated use). */
export function EvidenceLensScope({ children }: { children: ReactNode }): JSX.Element {
  const outer = useContext(EvidenceLensContext);
  return outer ? <>{children}</> : <EvidenceLensProvider>{children}</EvidenceLensProvider>;
}
