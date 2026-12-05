import { useEffect, useId, useRef, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, ScanText } from 'lucide-react';
import { Alert, Button, DemoBadge, Disclosure, Field, LoadingState, Select } from '../../components/ui';
import { ApiError, ServiceUnavailableError } from '../../lib/api/client';
import {
  DEMO_SCENARIOS,
  backendBookletReader,
  createDemoBookletReader,
  markPossibleDuplicates,
  type BookletExtraction,
  type BookletPage,
  type BookletReaderAdapter,
  type DemoScenarioId,
} from '../../lib/api/bookletReader';
import { DEFAULT_LOCALE, LOCALE_TO_API, isLocale } from '../../i18n';
import { useBookletImages, type BookletImage } from './imageStore';

type Phase =
  | { kind: 'idle' }
  | { kind: 'processing'; reader: 'backend' | 'demo' }
  /** The reason only: the reader's own message is never shown (it is technical and not translated). */
  | { kind: 'failed'; reason: 'unavailable' | 'rejected_input' | 'error' }
  | {
      kind: 'done';
      source: 'backend' | 'demo';
      records: number;
      pages: number;
      notes: number;
      failedPages: number[];
      /** Pages the reader transcribed only once (no agreement check): every entry needs a one-by-one review. */
      singleReadPages: number[];
      scenario: DemoScenarioId | null;
    };

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/** Page -> page of the earlier identical image, from the image store's duplicate flags. */
function duplicatePageMap(images: BookletImage[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const image of images) {
    if (!image.duplicateOf) continue;
    const original = images.find((i) => i.id === image.duplicateOf);
    if (original) map.set(image.page, original.page);
  }
  return map;
}

/**
 * Runs the booklet reader over the uploaded pages, only when the pharmacist asks for it.
 *
 * Real reading goes to this application's /api/booklet/read (one call per page). If that fails, the panel says so
 * and stops: it never switches to synthetic data on its own. Synthetic demonstration booklets (scenarios A-G) are a
 * separate, explicit action, always labelled. Every extracted record arrives unverified; the pharmacist reviews it
 * in section 2.
 */
export function ExtractionPanel({ onExtracted }: { onExtracted: (result: BookletExtraction) => void }): JSX.Element {
  const { t, i18n } = useTranslation();
  const store = useBookletImages();
  const baseId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [scenario, setScenario] = useState<DemoScenarioId>(DEMO_SCENARIOS[0]?.id ?? 'A');

  const locale = isLocale(i18n.language) ? i18n.language : DEFAULT_LOCALE;
  const count = store.images.length;
  const processing = phase.kind === 'processing';

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  async function run(reader: BookletReaderAdapter) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const images = store.images;
    const pages: BookletPage[] = images.map((i) => ({ image_id: i.id, page: i.page, file: i.file, name: i.name }));
    if (reader.kind === 'backend') store.setStatus('all', 'processing');
    setPhase({ kind: 'processing', reader: reader.kind });

    try {
      const raw = await reader.read(pages, LOCALE_TO_API[locale], controller.signal);
      // A newer read, a reset or unmount wins: never apply a late answer.
      if (controller.signal.aborted || abortRef.current !== controller) return;
      abortRef.current = null;

      // Identical uploaded images only matter for what was actually read from them. Demo fixtures are not read from
      // the images; the demo reader flags its own duplicate pages (scenario G).
      const duplicates = raw.source === 'backend' ? duplicatePageMap(images) : new Map<number, number>();
      const records = duplicates.size > 0 ? markPossibleDuplicates(raw.records, duplicates) : raw.records;
      const result: BookletExtraction = { ...raw, records };

      if (raw.source === 'backend') {
        const failed = new Set(raw.failed_pages.map((f) => f.image_id));
        for (const image of images) {
          if (failed.has(image.id)) store.setStatus(image.id, 'failed');
          else {
            const needsReview = records.some((r) => r.meta.image_id === image.id && r.verification_status !== 'verified');
            store.setStatus(image.id, needsReview ? 'review_required' : 'complete');
          }
        }
      }

      setPhase({
        kind: 'done',
        source: raw.source,
        records: records.length,
        pages: raw.source === 'backend' ? pages.length - raw.failed_pages.length : 0,
        notes: raw.notes.length,
        failedPages: raw.failed_pages.map((f) => f.page).sort((a, b) => a - b),
        singleReadPages: [...(raw.single_read_pages ?? [])].sort((a, b) => a - b),
        scenario: raw.source === 'demo' ? (raw.scenario ?? scenario) : null,
      });
      onExtracted(result);
    } catch (err) {
      if (controller.signal.aborted || isAbort(err)) return;
      if (abortRef.current === controller) abortRef.current = null;
      if (reader.kind === 'backend') store.setStatus('all', 'failed');
      setPhase({
        kind: 'failed',
        reason:
          err instanceof ServiceUnavailableError
            ? 'unavailable'
            : err instanceof ApiError && err.messageKey === 'apiError.invalidInput'
              ? 'rejected_input'
              : 'error',
      });
    }
  }

  const scenarioOptions = DEMO_SCENARIOS.map((s) => ({
    value: s.id,
    label: t('extraction.scenarioOption', { id: s.id, title: t(s.title_key) }),
  }));
  const scenarioTitle = (id: DemoScenarioId) => {
    const found = DEMO_SCENARIOS.find((s) => s.id === id);
    return found ? t(found.title_key) : id;
  };

  const demoPicker = (
    <div className="space-y-3 rounded-md border border-line bg-surface p-3">
      <p className="flex flex-wrap items-center gap-2">
        <DemoBadge label={t('extraction.demoBadge')} />
        <span className="text-ink-muted">{t('extraction.demoExplain')}</span>
      </p>
      <Field id={`${baseId}-scenario`} label={t('extraction.scenarioLabel')}>
        <Select
          id={`${baseId}-scenario`}
          value={scenario}
          options={scenarioOptions}
          onChange={(e) => setScenario(e.target.value as DemoScenarioId)}
          disabled={processing}
        />
      </Field>
      <Button
        variant="secondary"
        icon={<FlaskConical aria-hidden="true" className="size-5" />}
        loading={processing && phase.reader === 'demo'}
        disabled={processing}
        onClick={() => void run(createDemoBookletReader(scenario))}
      >
        {t('extraction.useDemo')}
      </Button>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          icon={<ScanText aria-hidden="true" className="size-5" />}
          disabled={count === 0 || processing}
          loading={processing && phase.reader === 'backend'}
          onClick={() => void run(backendBookletReader)}
        >
          {t('extraction.read')}
        </Button>
        <p className="min-w-0 flex-1 basis-48 text-[15px] leading-snug text-ink-muted">
          {count === 0 ? t('extraction.needImages') : t('extraction.readHint', { count })}
        </p>
      </div>

      {processing && (
        <LoadingState label={phase.reader === 'backend' ? t('extraction.processing') : t('extraction.processingDemo')} />
      )}

      {phase.kind === 'failed' && (
        <>
          <Alert tone="error" title={t('extraction.failedTitle')}>
            <p>
              {phase.reason === 'unavailable'
                ? t('extraction.unavailable')
                : phase.reason === 'rejected_input'
                  ? t('extraction.rejectedInput')
                  : t('extraction.rejected')}
            </p>
            <p className="mt-1">{t('extraction.failedNext')}</p>
          </Alert>
          {demoPicker}
        </>
      )}

      {phase.kind === 'done' && (
        <Alert
          tone={phase.records > 0 && phase.singleReadPages.length === 0 ? 'success' : 'warning'}
          title={phase.source === 'demo' ? t('extraction.demoDoneTitle') : t('extraction.doneTitle')}
        >
          {phase.source === 'demo' && (
            <p className="mb-1 flex flex-wrap items-center gap-2">
              <DemoBadge label={t('extraction.demoBadge')} />
              <span>
                {t('extraction.demoNotice', {
                  id: phase.scenario ?? '',
                  title: phase.scenario ? scenarioTitle(phase.scenario) : '',
                })}
              </span>
            </p>
          )}
          <p>
            {phase.source === 'demo'
              ? t('extraction.demoRecords', { count: phase.records })
              : t('extraction.doneRecords', { count: phase.records, pages: phase.pages })}
          </p>
          {phase.failedPages.length > 0 && (
            <p className="mt-1 font-semibold">
              {t('extraction.pagesFailed', { pages: phase.failedPages.join(', '), count: phase.failedPages.length })}
            </p>
          )}
          {phase.singleReadPages.length > 0 && (
            <p className="mt-1 font-semibold">
              {t('extraction.singleReadPages', {
                pages: phase.singleReadPages.join(', '),
                count: phase.singleReadPages.length,
              })}
            </p>
          )}
          {phase.notes > 0 && <p className="mt-1">{t('extraction.notes', { count: phase.notes })}</p>}
          <p className="mt-1">{t('extraction.reviewNext')}</p>
        </Alert>
      )}

      {phase.kind !== 'failed' && (
        <Disclosure id={`${baseId}-demo`} showLabel={t('extraction.demoShow')} hideLabel={t('extraction.demoHide')}>
          {demoPicker}
        </Disclosure>
      )}
    </div>
  );
}
