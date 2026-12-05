import { useEffect, useRef, useState } from 'react';
import type { BookletCrop } from '../../types/api';

/**
 * The part of the page photo an entry was read from, so the pharmacist compares the reading with the handwriting
 * without opening the booklet again. With no box from the reader the whole page is shown. Only the object URL of the
 * photo on this device is used; nothing is fetched. Renders nothing when the photo cannot be drawn.
 */
export function Crop({ src, crop, label }: { src: string | undefined; crop: BookletCrop | null; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) return;
    let live = true;
    const img = new Image();
    img.onload = () => {
      const c = ref.current;
      const ctx = c?.getContext('2d');
      if (!live || !c || !ctx || !img.naturalWidth || !img.naturalHeight) return;
      const W = img.naturalWidth;
      const H = img.naturalHeight;
      // the row and a margin around it (a date written above the line stays in view)
      const box = crop
        ? {
            x: Math.max(0, (crop.x - 0.04) * W),
            y: Math.max(0, (crop.y - crop.h * 0.6) * H),
            w: Math.min(W, (crop.w + 0.08) * W),
            h: Math.min(H, crop.h * 2.2 * H),
          }
        : { x: 0, y: 0, w: W, h: H };
      box.w = Math.min(box.w, W - box.x);
      box.h = Math.min(box.h, H - box.y);
      const scale = Math.min(1, 640 / box.w);
      c.width = Math.max(1, Math.round(box.w * scale));
      c.height = Math.max(1, Math.round(box.h * scale));
      ctx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
      if (crop) {
        ctx.strokeStyle = '#1455c3';
        ctx.lineWidth = 2;
        ctx.strokeRect((crop.x * W - box.x) * scale, (crop.y * H - box.y) * scale, crop.w * W * scale, crop.h * H * scale);
      }
    };
    img.onerror = () => live && setFailed(true);
    img.src = src;
    return () => {
      live = false;
    };
  }, [src, crop]);

  if (!src || failed) return null;
  return <canvas ref={ref} className="cx-crop" role="img" aria-label={label} data-whole={crop ? undefined : true} />;
}
