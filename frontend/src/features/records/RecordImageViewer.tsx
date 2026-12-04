import { useState } from 'react';
import { ZoomIn } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../../components/ui';
import type { ImageRegion } from '../assessment/model';
import { useBookletImages } from '../booklet/imageStore';

export interface RecordImageViewerProps {
  imageId: string | null;
  /** Page number shown in the alt text; falls back to the image's current position. */
  page: number | null;
  /** Where on the page the reader found the entry, as fractions of the image (contract `crop`). */
  region: ImageRegion | null;
}

function validRegion(r: ImageRegion | null): r is ImageRegion {
  if (!r) return false;
  const inside = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
  return inside(r.x) && inside(r.y) && inside(r.w) && inside(r.h) && r.w > 0 && r.h > 0;
}

function PageImage({ url, alt, region, className }: { url: string; alt: string; region: ImageRegion | null; className: string }) {
  return (
    <span className="relative inline-block max-w-full">
      <img src={url} alt={alt} className={className} />
      {validRegion(region) && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute rounded-sm border-2 border-primary"
          style={{
            left: `${region.x * 100}%`,
            top: `${region.y * 100}%`,
            width: `${region.w * 100}%`,
            height: `${region.h * 100}%`,
          }}
        />
      )}
    </span>
  );
}

/**
 * The booklet page a record was read from: a small preview that opens a larger view. Only the in-memory object URL
 * of the uploaded image is used; nothing is fetched. Renders nothing when the record has no image.
 */
export function RecordImageViewer({ imageId, page, region }: RecordImageViewerProps) {
  const { t } = useTranslation();
  const { get } = useBookletImages();
  const [open, setOpen] = useState(false);
  const image = imageId ? get(imageId) : undefined;
  if (!image || !image.url) return null;

  const pageNumber = page ?? image.page;
  const alt = t('records.image.alt', { page: pageNumber });

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group block max-w-full rounded-sm border border-line bg-page p-1 text-left hover:border-line-strong"
        aria-label={t('records.image.enlarge', { page: pageNumber })}
      >
        <PageImage url={image.url} alt={alt} region={region} className="block max-h-48 w-auto max-w-full rounded-sm" />
        <span className="mt-1 flex min-h-8 items-center gap-1.5 px-1 text-[15px] font-semibold text-primary group-hover:underline">
          <ZoomIn aria-hidden="true" className="size-4 shrink-0" />
          {t('records.image.enlargeShort')}
        </span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('records.image.title', { page: pageNumber })}>
        <PageImage url={image.url} alt={alt} region={region} className="block max-h-[70vh] w-full object-contain" />
        {validRegion(region) && <p className="mt-2 text-[15px] text-ink-muted">{t('records.image.regionHint')}</p>}
      </Dialog>
    </div>
  );
}
