import { useCallback, useMemo } from 'react';
import { useBookletImages, type AddImagesResult } from './imageStore';

/**
 * Seam for the mobile team's implementation: hand booklet page images to the current assessment.
 *
 * The images go through exactly the same path as a local upload (type and size checks, page limit, duplicate
 * detection, in-memory object URLs) and are marked with source "mobile". This module defines no device pairing,
 * no transport and no public upload URL: how images reach this browser window is the mobile team's part, agreed
 * separately. Call it from a component rendered inside the assessment page (BookletImagesProvider).
 *
 * @example
 *   const inbox = useBookletImageInbox();
 *   const result = await inbox.addImages([{ file: blobFromPhone, name: 'page-1.jpg' }]);
 *   // result.rejected / result.duplicates tell what needs attention; the pharmacist sees the same messages.
 */

export interface IncomingBookletImage {
  file: Blob;
  name?: string;
}

export interface BookletImageInbox {
  addImages(images: IncomingBookletImage[]): Promise<AddImagesResult>;
}

export function useBookletImageInbox(): BookletImageInbox {
  const { add } = useBookletImages();
  const addImages = useCallback(
    (images: IncomingBookletImage[]) =>
      add(
        images.map((i) => i.file),
        'mobile',
        images.map((i) => i.name ?? ''),
      ),
    [add],
  );
  return useMemo(() => ({ addImages }), [addImages]);
}
