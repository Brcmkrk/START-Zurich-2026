import { useEffect, useId, useRef, useState, type ChangeEvent, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, FileImage, Trash2 } from 'lucide-react';
import {
  Alert,
  Button,
  DemoBadge,
  Field,
  LoadingState,
  Panel,
  Select,
  StatusBadge,
  TextInput,
  fieldDescribedBy,
} from '../../components/ui';
import { ApiError, ServiceUnavailableError } from '../../lib/api/client';
import { readBooklet, type BookletEntry, type BookletRead } from '../../lib/api/booklet';
import { REFERENCE_DATE } from '../../lib/config';
import { formatIsoDate, isAfter, isIsoDate } from '../../lib/date';
import { DEFAULT_LOCALE, LOCALE_TO_API, isLocale } from '../../i18n';
import { VACCINE_IDS } from '../../types/api';
import type { DoseFormValues } from '../assessment/schema';
import { RECORDED_BOOKLET } from './recordings';

type Problem = { kind: 'unavailable' } | { kind: 'failed'; message: string | null } | null;

/** What the pharmacist decided for one entry: the date (and the vaccine if the reader did not recognise it). */
interface Resolution {
  date?: string;
  vaccine?: string;
}

function isUsableDate(value: string | null | undefined): value is string {
  return !!value && isIsoDate(value) && !isAfter(value, REFERENCE_DATE);
}

/** The reader's date if it is clear and usable; otherwise the pharmacist has to give it. Never expiry_raw. */
function readDate(entry: BookletEntry): string | undefined {
  return !entry.unclear && isUsableDate(entry.date) ? entry.date : undefined;
}

/** True if the reader's own reading can be used without a pharmacist decision. */
function readClearly(entry: BookletEntry): boolean {
  return readDate(entry) !== undefined && !!entry.vaccine;
}

/** The dose for an entry, or null while something is still missing. */
function doseFor(entry: BookletEntry, resolution: Resolution | undefined): DoseFormValues | null {
  const vaccine = entry.vaccine ?? resolution?.vaccine ?? '';
  const date = readDate(entry) ?? resolution?.date;
  if (!vaccine || !isUsableDate(date)) return null;
  const dose: DoseFormValues = { vaccine, date, source: 'booklet', confirmed: true };
  if (entry.product) dose.product = entry.product;
  return dose;
}

/**
 * Booklet confirm (#21, part B). The pharmacist chooses or takes a photo; the reader on the backend proposes entries;
 * unclear dates are decided by the pharmacist (one of the reader's alternatives or a typed date); confirmed entries
 * go to the vaccination history with source "booklet". The photo stays in memory: one object URL for the preview,
 * revoked on remove and unmount. If the reader cannot be reached, the recorded synthetic example from the API
 * contract can be loaded, always behind a DemoBadge.
 */
export function BookletPanel({ onConfirm }: { onConfirm: (doses: DoseFormValues[]) => void }): JSX.Element {
  const { t, i18n } = useTranslation();
  const fileId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [booklet, setBooklet] = useState<BookletRead | null>(null);
  const [demo, setDemo] = useState(false);
  const [resolutions, setResolutions] = useState<Record<string, Resolution>>({});
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [lastAdded, setLastAdded] = useState(0);

  const locale = isLocale(i18n.language) ? i18n.language : DEFAULT_LOCALE;

  function revokePreview() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setPreviewUrl(null);
  }

  function resetEntries() {
    setBooklet(null);
    setDemo(false);
    setResolutions({});
    setAdded(new Set());
    setLastAdded(0);
  }

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    },
    [],
  );

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    abortRef.current?.abort();
    revokePreview();
    resetEntries();
    setProblem(null);
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setPreviewUrl(url);

    const controller = new AbortController();
    abortRef.current = controller;
    setReading(true);
    try {
      const result = await readBooklet(file, LOCALE_TO_API[locale], controller.signal);
      if (controller.signal.aborted) return;
      setBooklet(result);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
      if (err instanceof ServiceUnavailableError) setProblem({ kind: 'unavailable' });
      else setProblem({ kind: 'failed', message: err instanceof ApiError ? err.message : null });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setReading(false);
      }
    }
  }

  function loadExample() {
    abortRef.current?.abort();
    abortRef.current = null;
    setReading(false);
    revokePreview();
    if (fileInputRef.current) fileInputRef.current.value = '';
    resetEntries();
    setProblem(null);
    setBooklet(RECORDED_BOOKLET);
    setDemo(true);
  }

  function removeAll() {
    abortRef.current?.abort();
    abortRef.current = null;
    setReading(false);
    revokePreview();
    if (fileInputRef.current) fileInputRef.current.value = '';
    resetEntries();
    setProblem(null);
  }

  function resolve(id: string, patch: Resolution) {
    setResolutions((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    setLastAdded(0);
  }

  const entries = booklet?.entries ?? [];
  const ready = entries
    .filter((e) => !added.has(e.id))
    .map((e) => ({ id: e.id, dose: doseFor(e, resolutions[e.id]) }))
    .filter((x): x is { id: string; dose: DoseFormValues } => x.dose !== null);
  const pending = entries.filter((e) => !added.has(e.id) && doseFor(e, resolutions[e.id]) === null).length;

  function addConfirmed() {
    if (ready.length === 0) return;
    onConfirm(ready.map((x) => x.dose));
    setAdded((prev) => new Set([...prev, ...ready.map((x) => x.id)]));
    setLastAdded(ready.length);
  }

  const hasContent = previewUrl !== null || booklet !== null || problem !== null;

  return (
    <Panel as="section" title={t('booklet.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-ink-muted">{t('booklet.description')}</p>

        <Field id={fileId} label={t('booklet.fileLabel')} hint={t('booklet.fileHint')}>
          <input
            ref={fileInputRef}
            id={fileId}
            type="file"
            accept="image/*"
            aria-describedby={fieldDescribedBy(fileId, { hint: true })}
            className="block w-full min-h-24 cursor-pointer border border-dashed border-line-strong bg-primary-soft px-4 py-6 text-base text-ink-muted transition-colors hover:border-accent hover:bg-surface file:mr-4 file:min-h-11 file:cursor-pointer file:border-0 file:bg-ink file:px-5 file:font-semibold file:text-white hover:file:bg-accent"
            onChange={(event) => void onFile(event)}
          />
        </Field>

        <div className="flex flex-wrap gap-2">
          {problem?.kind !== 'unavailable' && (
            <Button variant="ghost" icon={<FileImage aria-hidden="true" className="size-5 shrink-0" />} onClick={loadExample}>
              {t('booklet.loadExample')}
            </Button>
          )}
          {hasContent && (
            <Button variant="danger" icon={<Trash2 aria-hidden="true" className="size-5 shrink-0" />} onClick={removeAll}>
              {t('booklet.remove')}
            </Button>
          )}
        </div>

        {previewUrl && (
          <img
            src={previewUrl}
            alt={t('booklet.previewAlt')}
            className="max-h-[28rem] w-auto max-w-full self-start border border-line-strong"
          />
        )}

        {reading && <LoadingState label={t('booklet.reading')} />}

        {problem?.kind === 'unavailable' && (
          <Alert
            tone="warning"
            title={t('booklet.unavailableTitle')}
            actions={
              <Button variant="secondary" icon={<FileImage aria-hidden="true" className="size-5 shrink-0" />} onClick={loadExample}>
                {t('booklet.loadExample')}
              </Button>
            }
          >
            {t('booklet.unavailableBody')}
          </Alert>
        )}
        {problem?.kind === 'failed' && (
          <Alert tone="error" title={t('booklet.failedTitle')}>
            {problem.message ?? undefined}
          </Alert>
        )}

        {booklet && (
          <section aria-labelledby={`${fileId}-entries`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h3 id={`${fileId}-entries`} className="text-lg font-semibold leading-tight text-ink">
                {t('booklet.entriesTitle')}
              </h3>
              {demo && <DemoBadge label={t('results.demoBadge')} />}
            </div>
            {demo && <p className="text-ink-muted">{t('booklet.demoNotice')}</p>}

            <ol className="flex flex-col gap-3">
              {entries.map((entry, index) => (
                <EntryItem
                  key={entry.id}
                  entry={entry}
                  index={index + 1}
                  locale={locale}
                  resolution={resolutions[entry.id]}
                  added={added.has(entry.id)}
                  onResolve={(patch) => resolve(entry.id, patch)}
                />
              ))}
            </ol>

            {pending > 0 && <p className="font-semibold text-warning">{t('booklet.pending', { count: pending })}</p>}

            <div className="flex flex-col items-start gap-2">
              <Button
                variant="primary"
                icon={<Check aria-hidden="true" className="size-5 shrink-0" />}
                disabled={ready.length === 0}
                onClick={addConfirmed}
              >
                {ready.length > 0 ? t('booklet.addToHistory', { count: ready.length }) : t('booklet.nothingToAdd')}
              </Button>
            </div>
            {lastAdded > 0 && <Alert tone="success">{t('booklet.added', { count: lastAdded })}</Alert>}
          </section>
        )}
      </div>
    </Panel>
  );
}

interface EntryItemProps {
  entry: BookletEntry;
  index: number;
  locale: string;
  resolution: Resolution | undefined;
  added: boolean;
  onResolve: (patch: Resolution) => void;
}

function EntryItem({ entry, index, locale, resolution, added, onResolve }: EntryItemProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const dateId = `${baseId}-date`;
  const vaccineId = `${baseId}-vaccine`;
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);

  const clear = readClearly(entry);
  const needsDate = readDate(entry) === undefined;
  const needsVaccine = !entry.vaccine;
  const date = readDate(entry) ?? resolution?.date;
  const vaccine = entry.vaccine ?? resolution?.vaccine;
  const resolved = !clear && isUsableDate(date) && !!vaccine;
  const alternatives = entry.alternatives.filter(isUsableDate);

  const status = added
    ? { tone: 'success' as const, label: t('booklet.statusAdded') }
    : resolved
      ? { tone: 'success' as const, label: t('booklet.statusConfirmed') }
      : clear
        ? { tone: 'neutral' as const, label: t('booklet.statusRead') }
        : { tone: 'warning' as const, label: t('booklet.statusUnclear') };

  function applyTypedDate() {
    const value = draft.trim();
    if (!value) return setDraftError('validation.dateRequired');
    if (!isIsoDate(value)) return setDraftError('validation.invalidDate');
    if (isAfter(value, REFERENCE_DATE)) return setDraftError('validation.dateAfterReference');
    setDraftError(null);
    onResolve({ date: value });
  }

  return (
    <li className="border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {vaccine ? (
            <p className="font-semibold text-ink">{t(`vaccines.${vaccine}`, { defaultValue: vaccine })}</p>
          ) : (
            <>
              <p className="font-semibold text-ink">{entry.section_heading}</p>
              <p className="font-semibold text-warning">{t('booklet.vaccineUnknown')}</p>
            </>
          )}
          <p className={isUsableDate(date) ? 'text-ink' : 'text-ink-muted'}>
            {isUsableDate(date) ? formatIsoDate(date, locale) : t('booklet.dateMissing')}
          </p>
        </div>
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
      </div>

      <details className="mt-2 text-[15px] text-ink-muted">
        <summary className="cursor-pointer select-none font-semibold text-ink hover:text-accent">
          {t('booklet.details', { index })}
        </summary>
        <div className="mt-1 flex flex-col gap-0.5">
          <p>{entry.section_heading}</p>
          <p>{t('booklet.read', { raw: entry.date_raw })}</p>
          {entry.product && <p>{t('booklet.product', { product: entry.product })}</p>}
          {entry.lot && <p>{t('booklet.lot', { lot: entry.lot })}</p>}
          {entry.expiry_raw && <p>{t('booklet.expiry', { expiry: entry.expiry_raw })}</p>}
          <p>
            {t('booklet.confidence', {
              value: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(entry.confidence),
            })}
          </p>
        </div>
      </details>

      {!added && (needsDate || needsVaccine) && (
        <div className="mt-3 flex flex-col gap-3 border-l-4 border-warning bg-warning-soft p-3">
          {entry.unclear_reason && (
            <p className="font-semibold text-ink">{t('booklet.unclearReason', { reason: entry.unclear_reason })}</p>
          )}

          {needsDate && alternatives.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {alternatives.map((alt) => (
                <Button
                  key={alt}
                  variant={resolution?.date === alt ? 'primary' : 'secondary'}
                  aria-pressed={resolution?.date === alt}
                  onClick={() => {
                    setDraftError(null);
                    onResolve({ date: alt });
                  }}
                >
                  {t('booklet.chooseAlternative', { date: formatIsoDate(alt, locale) })}
                </Button>
              ))}
            </div>
          )}

          {needsDate && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="sm:w-56">
                <Field id={dateId} label={t('booklet.otherDateLabel')} error={draftError ? t(draftError) : undefined}>
                  <TextInput
                    id={dateId}
                    type="date"
                    max={REFERENCE_DATE}
                    value={draft}
                    invalid={!!draftError}
                    aria-describedby={fieldDescribedBy(dateId, { error: draftError })}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                </Field>
              </div>
              <Button variant="secondary" onClick={applyTypedDate}>
                {t('booklet.useOtherDate')}
              </Button>
            </div>
          )}

          {needsVaccine && (
            <div className="sm:w-80">
              <Field id={vaccineId} label={t('booklet.vaccineLabel')}>
                <Select
                  id={vaccineId}
                  placeholder={t('history.vaccinePlaceholder')}
                  value={resolution?.vaccine ?? ''}
                  options={VACCINE_IDS.map((id) => ({ value: id, label: t(`vaccines.${id}`) }))}
                  onChange={(event) => onResolve({ vaccine: event.target.value || undefined })}
                />
              </Field>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
