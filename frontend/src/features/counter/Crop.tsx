import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BookletCrop } from '../../types/api';
import { COUNTER_NS } from './strings';

/**
 * The part of the page photo an entry was read from, so the pharmacist compares the reading with the handwriting
 * without opening the booklet again. With no box from the reader (the local reader draws none) the whole page is
 * shown. Either opens full size in a dialog, where handwriting can be read. Only the object URL of the photo on this
 * device is used; nothing is fetched. Renders nothing when the photo cannot be drawn.
 */
export function Crop({ src, crop, label }: { src: string | undefined; crop: BookletCrop | null; label: string }) {
  const { t } = useTranslation(COUNTER_NS);
  const ref = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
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
      const scale = Math.min(1, 720 / box.w);
      c.width = Math.max(1, Math.round(box.w * scale));
      c.height = Math.max(1, Math.round(box.h * scale));
      ctx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
      if (crop) {
        ctx.strokeStyle = '#e8a400';
        ctx.lineWidth = 3;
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
  return (
    <div className="cx-crop-wrap">
      <canvas ref={ref} className="cx-crop" role="img" aria-label={label} data-whole={crop ? undefined : true} />
      <button type="button" className="cx-link cx-crop-open" onClick={() => dialog.current?.showModal()}>
        {t('cropEnlarge')}
      </button>
      <dialog
        ref={dialog}
        className="cx-crop-dialog"
        aria-label={label}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <div className="cx-crop-full">
          <img src={src} alt={label} />
          {crop ? (
            <span
              aria-hidden="true"
              className="cx-crop-box"
              style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
            />
          ) : null}
        </div>
        <button type="button" className="cx-btn" onClick={() => dialog.current?.close()}>
          {t('close')}
        </button>
      </dialog>
    </div>
  );
}
