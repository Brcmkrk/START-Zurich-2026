import { useId, useRef, useState, type ChangeEvent, type DragEvent, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  CircleCheck,
  CircleExclamationPoint,
  ImagePlus,
  LoaderCircle,
  RefreshCw,
  Trash2,
  TriangleExclamationPoint,
} from 'lucide-react';
import { Alert, Button, StatusBadge, cx, type Tone } from '../../components/ui';
import { ACCEPTED_IMAGE_TYPES, READER_CONTEXT, UPLOAD_LIMITS } from '../../lib/config';
import {
  useBookletImages,
  type AddImagesResult,
  type BookletImage,
  type BookletImageSource,
  type BookletImageStatus,
} from './imageStore';

const ACCEPT = (ACCEPTED_IMAGE_TYPES as readonly string[]).join(',');
const MB = 1024 * 1024;

const STATUS_TONE: Record<BookletImageStatus, Tone> = {
  ready: 'neutral',
  processing: 'info',
  complete: 'success',
  review_required: 'warning',
  failed: 'error',
};

function StatusIcon({ status }: { status: BookletImageStatus }) {
  const className = 'size-4 shrink-0';
  switch (status) {
    case 'ready':
      return <ImagePlus aria-hidden="true" className={className} />;
    case 'processing':
      return <LoaderCircle aria-hidden="true" className={cx(className, 'animate-spin')} />;
    case 'complete':
      return <CircleCheck aria-hidden="true" className={className} />;
    case 'review_required':
      return <TriangleExclamationPoint aria-hidden="true" className={className} />;
    case 'failed':
      return <CircleExclamationPoint aria-hidden="true" className={className} />;
  }
}

/**
 * Booklet page upload: several JPG/PNG images by drag and drop, file selection or the device camera. Small previews
 * (object URLs from the image store), page order, replace, remove, and a warning when two images have identical
 * content. Nothing is sent anywhere here: reading happens only in ExtractionPanel, on the pharmacist's request.
 */
export function BookletUpload(): JSX.Element {
  const { t, i18n } = useTranslation();
  const store = useBookletImages();
  const baseId = useId();
  const filesRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState<AddImagesResult['rejected']>([]);
  const [announcement, setAnnouncement] = useState('');

  const busy = store.images.some((i) => i.status === 'processing');
  const count = store.images.length;
  const maxMb = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(UPLOAD_LIMITS.maxFileBytes / MB);

  function sizeLabel(bytes: number): string {
    const value = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(
      bytes / MB,
    );
    return t('upload.sizeMb', { value });
  }

  function report(result: AddImagesResult, verb: 'added' | 'replaced', page?: number) {
    setRejected(result.rejected);
    const parts: string[] = [];
    if (verb === 'added' && result.added.length > 0) parts.push(t('upload.announce.added', { count: result.added.length }));
    if (verb === 'replaced' && result.added.length > 0 && page) parts.push(t('upload.announce.replaced', { page }));
    if (result.duplicates.length > 0) parts.push(t('upload.announce.duplicates', { count: result.duplicates.length }));
    if (result.rejected.length > 0) parts.push(t('upload.announce.rejected', { count: result.rejected.length }));
    setAnnouncement(parts.join(' '));
  }

  async function addFiles(list: FileList | null, source: BookletImageSource) {
    const files = list ? Array.from(list) : [];
    if (files.length === 0) return;
    report(await store.add(files, source), 'added');
  }

  function onInput(source: BookletImageSource) {
    return (event: ChangeEvent<HTMLInputElement>) => {
      const list = event.target.files;
      void addFiles(list, source).finally(() => {
        // Allow choosing the same file again (e.g. after removing it).
        event.target.value = '';
      });
    };
  }

  async function onReplaceInput(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const id = replaceTarget.current;
    replaceTarget.current = null;
    event.target.value = '';
    if (!file || !id) return;
    const page = store.get(id)?.page;
    report(await store.replace(id, file), 'replaced', page);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    void addFiles(event.dataTransfer?.files ?? null, 'local');
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!dragging) setDragging(true);
  }

  function remove(image: BookletImage) {
    store.remove(image.id);
    setAnnouncement(t('upload.announce.removed', { page: image.page }));
  }

  function move(image: BookletImage, direction: -1 | 1) {
    store.move(image.id, direction);
    setAnnouncement(t('upload.announce.moved', { from: image.page, to: image.page + direction }));
  }

  function startReplace(image: BookletImage) {
    replaceTarget.current = image.id;
    replaceRef.current?.click();
  }

  const pageOf = (id: string) => store.images.find((i) => i.id === id)?.page;

  return (
    <div className="space-y-3">
      <div
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cx(
          'rounded-md border border-dashed p-4',
          dragging ? 'border-primary bg-primary-soft' : 'border-line-strong bg-page',
        )}
      >
        <p className="text-ink">{t('upload.dropzone')}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon={<ImagePlus aria-hidden="true" className="size-5" />}
            disabled={busy}
            onClick={() => filesRef.current?.click()}
          >
            {t('upload.choose')}
          </Button>
          <Button
            variant="secondary"
            icon={<Camera aria-hidden="true" className="size-5" />}
            disabled={busy}
            onClick={() => cameraRef.current?.click()}
          >
            {t('upload.camera')}
          </Button>
        </div>
        <p id={`${baseId}-limits`} className="mt-2 text-[15px] leading-snug text-ink-muted">
          {t('upload.limits', { size: maxMb, pages: UPLOAD_LIMITS.maxPages })}
        </p>
        <p className="mt-1 text-[15px] leading-snug text-ink-muted">{t('upload.privacy', READER_CONTEXT)}</p>
        {/* Hidden native inputs: the buttons above are the accessible controls. */}
        <input
          ref={filesRef}
          type="file"
          name="booklet-images"
          accept={ACCEPT}
          multiple
          hidden
          onChange={onInput('local')}
        />
        <input
          ref={cameraRef}
          type="file"
          name="booklet-camera"
          accept={ACCEPT}
          capture="environment"
          hidden
          onChange={onInput('camera')}
        />
        <input ref={replaceRef} type="file" name="booklet-replace" accept={ACCEPT} hidden onChange={onReplaceInput} />
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {rejected.length > 0 && (
        <Alert tone="warning" title={t('upload.rejectedTitle')}>
          <ul className="list-disc space-y-0.5 pl-5">
            {rejected.map((r, index) => (
              <li key={`${r.name}-${index}`} className="break-words">
                {t(`upload.rejected.${r.reason}`, { name: r.name, size: maxMb, pages: UPLOAD_LIMITS.maxPages })}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      {count === 0 ? (
        <p className="text-ink-muted">{t('upload.empty')}</p>
      ) : (
        <ol aria-label={t('upload.pagesList', { count })} className="divide-y divide-line rounded-md border border-line bg-surface">
          {store.images.map((image, index) => {
            const duplicatePage = image.duplicateOf ? pageOf(image.duplicateOf) : undefined;
            return (
              <li key={image.id} className="flex flex-wrap items-start gap-3 p-3">
                {image.url ? (
                  <img
                    src={image.url}
                    alt={t('upload.previewAlt', { page: image.page })}
                    className="h-20 w-16 shrink-0 rounded-sm border border-line bg-page object-cover"
                  />
                ) : (
                  <div aria-hidden="true" className="h-20 w-16 shrink-0 rounded-sm border border-line bg-page" />
                )}
                <div className="min-w-0 flex-1 basis-40 space-y-1">
                  <p className="font-semibold text-ink">{t('upload.pageLabel', { page: image.page })}</p>
                  <p className="break-all text-[15px] leading-snug text-ink-muted">
                    {image.name} · {sizeLabel(image.size)}
                    {image.source !== 'local' && <> · {t(`upload.source.${image.source}`)}</>}
                  </p>
                  <StatusBadge tone={STATUS_TONE[image.status]} icon={<StatusIcon status={image.status} />}>
                    {t(`upload.status.${image.status}`)}
                  </StatusBadge>
                  {duplicatePage !== undefined && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <p className="flex items-start gap-1.5 font-semibold text-warning">
                        <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                        <span>{t('upload.duplicate', { page: duplicatePage })}</span>
                      </p>
                      <Button variant="danger" disabled={busy} onClick={() => remove(image)}>
                        {t('upload.duplicateRemove', { page: image.page })}
                      </Button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    className="min-w-11 px-2"
                    aria-label={t('upload.moveUp', { page: image.page })}
                    title={t('upload.moveUp', { page: image.page })}
                    disabled={busy || index === 0}
                    onClick={() => move(image, -1)}
                    icon={<ArrowUp aria-hidden="true" className="size-5" />}
                  />
                  <Button
                    variant="ghost"
                    className="min-w-11 px-2"
                    aria-label={t('upload.moveDown', { page: image.page })}
                    title={t('upload.moveDown', { page: image.page })}
                    disabled={busy || index === count - 1}
                    onClick={() => move(image, 1)}
                    icon={<ArrowDown aria-hidden="true" className="size-5" />}
                  />
                  <Button
                    variant="ghost"
                    className="min-w-11 px-2"
                    aria-label={t('upload.replace', { page: image.page })}
                    title={t('upload.replace', { page: image.page })}
                    disabled={busy}
                    onClick={() => startReplace(image)}
                    icon={<RefreshCw aria-hidden="true" className="size-5" />}
                  />
                  <Button
                    variant="ghost"
                    className="min-w-11 px-2 text-error hover:bg-error-soft"
                    aria-label={t('upload.remove', { page: image.page })}
                    title={t('upload.remove', { page: image.page })}
                    disabled={busy}
                    onClick={() => remove(image)}
                    icon={<Trash2 aria-hidden="true" className="size-5" />}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
