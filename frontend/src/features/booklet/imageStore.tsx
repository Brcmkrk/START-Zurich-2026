import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { ACCEPTED_IMAGE_TYPES, UPLOAD_LIMITS } from '../../lib/config';
import { sha256Hex } from '../../lib/fileHash';
import { newId } from '../../lib/ids';

/**
 * In-memory store for the booklet page images of one assessment. Nothing leaves memory: no storage, no URL, no
 * upload until the pharmacist presses "Read booklet" (and then only to this application's own /api). Every preview
 * is an object URL that is revoked when the image is removed or replaced, when the store is cleared and when the
 * provider unmounts (the assessment page remounts on "Clear assessment", which empties everything).
 *
 * Duplicates (identical content, by SHA-256) are kept and flagged, never dropped silently: the pharmacist decides.
 */

export type BookletImageSource = 'local' | 'camera' | 'mobile';
export type BookletImageStatus = 'ready' | 'processing' | 'complete' | 'review_required' | 'failed';

export interface BookletImage {
  id: string;
  name: string;
  size: number;
  type: string;
  /** Object URL for previews. Empty if the browser cannot create one. */
  url: string;
  /** SHA-256 of the content (hex), or a fingerprint where Web Crypto is missing. */
  hash: string;
  /** 1-based position in the current order: the page number the reader and the records refer to. */
  page: number;
  source: BookletImageSource;
  /** id of the earlier image with identical content, or null. */
  duplicateOf: string | null;
  status: BookletImageStatus;
  /** The image itself, kept in memory for the reader. */
  file: Blob;
}

export type RejectReason = 'type' | 'size' | 'limit';

export interface AddImagesResult {
  added: string[];
  rejected: { name: string; reason: RejectReason }[];
  duplicates: { id: string; duplicateOf: string }[];
}

export interface BookletImagesApi {
  images: BookletImage[];
  add(files: (File | Blob)[], source: BookletImageSource, names?: string[]): Promise<AddImagesResult>;
  remove(id: string): void;
  replace(id: string, file: File | Blob): Promise<AddImagesResult>;
  move(id: string, direction: -1 | 1): void;
  clearAll(): void;
  get(id: string): BookletImage | undefined;
  setStatus(id: string | 'all', status: BookletImageStatus): void;
}

const BookletImagesContext = createContext<BookletImagesApi | null>(null);

function fileName(file: File | Blob, fallback: string | undefined, index: number): string {
  const own = (file as File).name;
  if (typeof own === 'string' && own.trim()) return own;
  if (fallback && fallback.trim()) return fallback;
  return `image-${index + 1}`;
}

function rejectReason(file: Blob): RejectReason | null {
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) return 'type';
  if (file.size > UPLOAD_LIMITS.maxFileBytes) return 'size';
  return null;
}

function createUrl(file: Blob): string {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
}

function revokeUrl(url: string): void {
  if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

/** Page numbers follow the order; an image is a duplicate of the first earlier image with the same content. */
function normalise(list: BookletImage[]): BookletImage[] {
  const firstByHash = new Map<string, string>();
  return list.map((image, index) => {
    const original = firstByHash.get(image.hash);
    if (!original) firstByHash.set(image.hash, image.id);
    const duplicateOf = original ?? null;
    const page = index + 1;
    return image.page === page && image.duplicateOf === duplicateOf ? image : { ...image, page, duplicateOf };
  });
}

export function BookletImagesProvider({ children }: { children: ReactNode }): JSX.Element {
  const [images, setImages] = useState<BookletImage[]>([]);
  // Mirror of the latest list for async work (hashing) and for cleanup on unmount.
  const imagesRef = useRef<BookletImage[]>([]);
  const mountedRef = useRef(true);
  // Adds run one after another, so the page limit and duplicate checks always see the previous add.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  const commit = useCallback((next: BookletImage[]) => {
    const normalised = normalise(next);
    imagesRef.current = normalised;
    setImages(normalised);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const image of imagesRef.current) revokeUrl(image.url);
      imagesRef.current = [];
    };
  }, []);

  const add = useCallback(
    (files: (File | Blob)[], source: BookletImageSource, names?: string[]): Promise<AddImagesResult> => {
      const run = async (): Promise<AddImagesResult> => {
        const result: AddImagesResult = { added: [], rejected: [], duplicates: [] };
        const accepted: BookletImage[] = [];
        let count = imagesRef.current.length;
        for (const [index, file] of files.entries()) {
          const name = fileName(file, names?.[index], count);
          const reason = rejectReason(file);
          if (reason) {
            result.rejected.push({ name, reason });
            continue;
          }
          if (count >= UPLOAD_LIMITS.maxPages) {
            result.rejected.push({ name, reason: 'limit' });
            continue;
          }
          const hash = await sha256Hex(file);
          if (!mountedRef.current) {
            // Cleared or unmounted while hashing: release the previews already made for this batch.
            for (const image of accepted) revokeUrl(image.url);
            return { added: [], rejected: [], duplicates: [] };
          }
          accepted.push({
            id: newId('img'),
            name,
            size: file.size,
            type: file.type,
            url: createUrl(file),
            hash,
            page: 0,
            source,
            duplicateOf: null,
            status: 'ready',
            file,
          });
          count += 1;
        }
        if (accepted.length === 0) return result;
        const next = normalise([...imagesRef.current, ...accepted]);
        commit(next);
        for (const image of next) {
          if (!accepted.some((a) => a.id === image.id)) continue;
          result.added.push(image.id);
          if (image.duplicateOf) result.duplicates.push({ id: image.id, duplicateOf: image.duplicateOf });
        }
        return result;
      };
      const task = queueRef.current.then(run, run);
      queueRef.current = task.catch(() => undefined);
      return task;
    },
    [commit],
  );

  const remove = useCallback(
    (id: string) => {
      const target = imagesRef.current.find((i) => i.id === id);
      if (!target) return;
      revokeUrl(target.url);
      commit(imagesRef.current.filter((i) => i.id !== id));
    },
    [commit],
  );

  const replace = useCallback(
    (id: string, file: File | Blob): Promise<AddImagesResult> => {
      const run = async (): Promise<AddImagesResult> => {
        const name = fileName(file, undefined, 0);
        const reason = rejectReason(file);
        if (reason) return { added: [], rejected: [{ name, reason }], duplicates: [] };
        if (!imagesRef.current.some((i) => i.id === id)) return { added: [], rejected: [], duplicates: [] };
        const hash = await sha256Hex(file);
        if (!mountedRef.current) return { added: [], rejected: [], duplicates: [] };
        const current = imagesRef.current.find((i) => i.id === id);
        if (!current) return { added: [], rejected: [], duplicates: [] };
        revokeUrl(current.url);
        const next = normalise(
          imagesRef.current.map((i) =>
            i.id === id
              ? { ...i, name, size: file.size, type: file.type, url: createUrl(file), hash, status: 'ready' as const, file }
              : i,
          ),
        );
        commit(next);
        const replaced = next.find((i) => i.id === id);
        return {
          added: [id],
          rejected: [],
          duplicates: replaced?.duplicateOf ? [{ id, duplicateOf: replaced.duplicateOf }] : [],
        };
      };
      const task = queueRef.current.then(run, run);
      queueRef.current = task.catch(() => undefined);
      return task;
    },
    [commit],
  );

  const move = useCallback(
    (id: string, direction: -1 | 1) => {
      const list = [...imagesRef.current];
      const index = list.findIndex((i) => i.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= list.length) return;
      const [item] = list.splice(index, 1);
      if (!item) return;
      list.splice(target, 0, item);
      commit(list);
    },
    [commit],
  );

  const clearAll = useCallback(() => {
    for (const image of imagesRef.current) revokeUrl(image.url);
    commit([]);
  }, [commit]);

  const get = useCallback((id: string) => imagesRef.current.find((i) => i.id === id), []);

  const setStatus = useCallback(
    (id: string | 'all', status: BookletImageStatus) => {
      commit(imagesRef.current.map((i) => (id === 'all' || i.id === id ? { ...i, status } : i)));
    },
    [commit],
  );

  const api = useMemo<BookletImagesApi>(
    () => ({ images, add, remove, replace, move, clearAll, get, setStatus }),
    [images, add, remove, replace, move, clearAll, get, setStatus],
  );

  return <BookletImagesContext.Provider value={api}>{children}</BookletImagesContext.Provider>;
}

/** The booklet images of the current assessment. Must be used inside BookletImagesProvider. */
export function useBookletImages(): BookletImagesApi {
  const api = useContext(BookletImagesContext);
  if (!api) throw new Error('useBookletImages must be used inside BookletImagesProvider');
  return api;
}
