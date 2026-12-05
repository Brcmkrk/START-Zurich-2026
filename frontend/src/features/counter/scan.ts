import { readExifOrientation } from '../evidence-lens/lib/orientation';

/**
 * The scan as the browser shows it. A photo that EXIF marks as turned is drawn upright onto a canvas (the browser
 * applies the orientation when it decodes) and sent as that image, so the boxes the reader returns match the picture
 * on screen. Upright photos and other formats go unchanged, byte for byte, at full size, and so does any photo this
 * step cannot read or convert.
 */
export async function uprightScan(file: File): Promise<File> {
  if (file.type !== 'image/jpeg') return file;
  // the reader's crop boxes refer to the pixels it receives, so a turned photo is sent as it is shown
  const o = await readExifOrientation(file); // null when unreadable: sent as it is
  if (o == null || o === 1 || typeof createImageBitmap !== 'function') return file;
  try {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    img.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.95));
    return blob ? new File([blob], file.name, { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}
