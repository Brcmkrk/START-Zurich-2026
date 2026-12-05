import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ChoiceGroup, cx, Field, FieldError, fieldDescribedBy, TextInput } from '../../components/ui';
import { controlClass } from '../../components/ui/TextInput';
import { formatPartialDate, isPartialAfter, parsePartialDate } from '../../lib/datePrecision';
import { DEFAULT_ANTIGENS } from '../assessment/catalogue';
import {
  ANTIGEN_IDS,
  CORE_VACCINE_IDS,
  DATE_PRECISIONS,
  HISTORICAL_VACCINE_IDS,
  type AntigenId,
  type CatalogueId,
  type DatePrecision,
  type RecordDraft,
} from '../assessment/model';
import { RecordImageViewer } from './RecordImageViewer';

export interface RecordEditorProps {
  record: RecordDraft;
  mode: 'add' | 'edit';
  /** Exact ISO assessment date: an administration date after it is a typing error. */
  assessmentDate: string;
  onSave: (record: RecordDraft) => void;
  onCancel: () => void;
}

type Errors = Partial<Record<'category' | 'date', string>>;

const HISTORY_ONLY = HISTORICAL_VACCINE_IDS.filter((id) => id !== 'other');

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v));
}

/**
 * Add or correct one vaccination record. The date is typed at the precision the source gives (exact date, month and
 * year, year only, or unknown) and is never padded. Saving marks the record as confirmed by the pharmacist; the
 * original booklet text stays as it was read. No medical interpretation happens here.
 *
 * This sits inside the assessment <form>, so it is a group, not a nested form: Enter in a field saves the record
 * instead of submitting the assessment.
 */
export function RecordEditor({ record, mode, assessmentDate, onSave, onCancel }: RecordEditorProps) {
  const { t, i18n } = useTranslation();
  const base = useId();
  const ids = {
    title: `${base}-title`,
    category: `${base}-category`,
    name: `${base}-name`,
    date: `${base}-date`,
    dose: `${base}-dose`,
    note: `${base}-note`,
    antigens: `${base}-antigens`,
  };
  const categoryRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  const [category, setCategory] = useState<CatalogueId | ''>(record.vaccine_id ?? '');
  const [antigens, setAntigens] = useState<AntigenId[]>(record.antigen_components);
  const [antigensOpen, setAntigensOpen] = useState(record.antigen_components.length === 0);
  const [originalName, setOriginalName] = useState(record.original_vaccine_name ?? '');
  const [precision, setPrecision] = useState<DatePrecision>(record.date_precision);
  const [dateText, setDateText] = useState(
    formatPartialDate(record.administration_date, record.date_precision, i18n.language),
  );
  const [dose, setDose] = useState(record.dose_annotation ?? '');
  const [note, setNote] = useState(record.meta.note ?? '');
  const [errors, setErrors] = useState<Errors>({});

  useEffect(() => {
    categoryRef.current?.focus();
  }, []);

  function changeCategory(next: CatalogueId | '') {
    const previousDefault = category ? (DEFAULT_ANTIGENS[category] ?? []) : [];
    const nextDefault = next ? (DEFAULT_ANTIGENS[next] ?? []) : [];
    // Prefill only what is true by definition of the category, and only over an empty or untouched default.
    if (antigens.length === 0 || sameSet(antigens, previousDefault)) {
      setAntigens(nextDefault);
      if (nextDefault.length === 0) setAntigensOpen(true);
    }
    setCategory(next);
    if (errors.category) setErrors((e) => ({ ...e, category: undefined }));
  }

  function toggleAntigen(id: AntigenId, checked: boolean) {
    setAntigens((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return ANTIGEN_IDS.filter((a) => next.has(a));
    });
  }

  function save() {
    const nextErrors: Errors = {};
    if (!category) nextErrors.category = t('records.editor.errors.category');

    let value: string | null = null;
    const typed = dateText.trim();
    if (precision !== 'unknown') {
      const parsed = parsePartialDate(typed);
      if (!typed) nextErrors.date = t('records.editor.errors.dateRequired');
      else if (!parsed.valid || parsed.precision !== precision || parsed.value === null) {
        nextErrors.date = t('records.editor.errors.dateFormat', { format: t(`datePrecision.format.${precision}`) });
      } else if (isPartialAfter(parsed.value, precision, assessmentDate)) {
        nextErrors.date = t('records.editor.errors.dateAfterAssessment');
      } else {
        value = parsed.value;
      }
    }

    setErrors(nextErrors);
    if (nextErrors.category) {
      categoryRef.current?.focus();
      return;
    }
    if (nextErrors.date) {
      dateRef.current?.focus();
      return;
    }
    if (!category) return;

    const extracted = record.meta.origin === 'extracted';
    onSave({
      ...record,
      vaccine_id: category,
      antigen_components: antigens,
      original_vaccine_name: originalName.trim() || null,
      administration_date: value,
      date_precision: precision,
      // The booklet's own text stays as read; for a manual record the typed text is the original.
      original_date_text: extracted ? record.original_date_text : precision === 'unknown' ? null : typed,
      dose_annotation: dose.trim() || null,
      verification_status: 'verified',
      meta: { ...record.meta, note: note.trim() || null, human_confirmed: true },
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
      return;
    }
    const target = e.target as HTMLElement;
    if (e.key === 'Enter' && target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'radio') {
      e.preventDefault();
      save();
    }
  }

  const precisionOptions = DATE_PRECISIONS.map((p) => ({ value: p, label: t(`datePrecision.${p}`) }));
  const selectedAntigens = antigens.map((a) => t(`antigen.${a}`)).join(', ');
  const hasImage = Boolean(record.meta.image_id);

  const fields = (
    <div className="grid min-w-0 gap-3 @xl:grid-cols-2">
      <div className="@xl:col-span-2">
        <Field id={ids.category} label={t('records.editor.category')} error={errors.category} required>
          <div className="relative">
            <select
              ref={categoryRef}
              id={ids.category}
              value={category}
              onChange={(e) => changeCategory(e.target.value as CatalogueId | '')}
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={fieldDescribedBy(ids.category, { error: errors.category })}
              className={cx(controlClass, errors.category ? 'border-error ring-1 ring-error' : 'border-line-strong')}
            >
              <option value="">{t('records.editor.categoryPlaceholder')}</option>
              <optgroup label={t('catalogue.group.core')}>
                {CORE_VACCINE_IDS.map((id) => (
                  <option key={id} value={id}>
                    {t(`catalogue.${id}`)}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('catalogue.group.historical')}>
                {HISTORY_ONLY.map((id) => (
                  <option key={id} value={id}>
                    {t(`catalogue.${id}`)}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('records.editor.groupOther')}>
                <option value="other">{t('catalogue.other')}</option>
              </optgroup>
            </select>
          </div>
        </Field>
      </div>

      <Field id={ids.name} label={t('records.editor.originalName')} hint={t('records.editor.originalNameHint')}>
        <TextInput
          id={ids.name}
          value={originalName}
          onChange={(e) => setOriginalName(e.target.value)}
          aria-describedby={fieldDescribedBy(ids.name, { hint: true })}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>

      <Field id={ids.dose} label={t('records.editor.dose')} hint={t('records.editor.doseHint')}>
        <TextInput
          id={ids.dose}
          value={dose}
          onChange={(e) => setDose(e.target.value)}
          aria-describedby={fieldDescribedBy(ids.dose, { hint: true })}
          autoComplete="off"
        />
      </Field>

      <div className="@xl:col-span-2">
        <ChoiceGroup
          name={`${base}-precision`}
          legend={t('records.editor.precisionLegend')}
          options={precisionOptions}
          value={precision}
          onChange={(v) => {
            setPrecision(v as DatePrecision);
            if (errors.date) setErrors((e) => ({ ...e, date: undefined }));
          }}
        />
      </div>

      {precision !== 'unknown' ? (
        <Field
          id={ids.date}
          label={t('records.editor.date')}
          hint={t('records.editor.dateHint', { format: t(`datePrecision.format.${precision}`) })}
          error={errors.date}
          required
        >
          <TextInput
            ref={dateRef}
            id={ids.date}
            value={dateText}
            onChange={(e) => setDateText(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            invalid={Boolean(errors.date)}
            aria-describedby={fieldDescribedBy(ids.date, { hint: true, error: errors.date })}
          />
        </Field>
      ) : (
        <p className="self-end text-[15px] leading-snug text-ink-muted">{t('records.editor.unknownDateNote')}</p>
      )}

      <Field id={ids.note} label={t('records.editor.note')}>
        <TextInput id={ids.note} value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
      </Field>

      <div className="@xl:col-span-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-ink">{t('records.editor.antigens')}</span>
          <span className="text-ink-muted">{selectedAntigens || t('records.editor.antigensNone')}</span>
          <button
            type="button"
            aria-expanded={antigensOpen}
            aria-controls={ids.antigens}
            onClick={() => setAntigensOpen((v) => !v)}
            className="min-h-11 rounded-sm px-1 font-semibold text-primary hover:text-primary-hover hover:underline"
          >
            {antigensOpen ? t('records.editor.antigensHide') : t('records.editor.antigensChange')}
          </button>
        </div>
        <fieldset id={ids.antigens} hidden={!antigensOpen} className="mt-1 min-w-0">
          <legend className="sr-only">{t('records.editor.antigens')}</legend>
          <p className="mb-1 text-[15px] leading-snug text-ink-muted">{t('records.editor.antigensHint')}</p>
          <div className="grid grid-cols-2 gap-x-3 @xl:grid-cols-3">
            {ANTIGEN_IDS.map((a) => {
              const id = `${ids.antigens}-${a}`;
              return (
                <label
                  key={a}
                  htmlFor={id}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 leading-snug text-ink hover:bg-page"
                >
                  <input
                    id={id}
                    type="checkbox"
                    className="size-5 shrink-0 accent-primary"
                    checked={antigens.includes(a)}
                    onChange={(e) => toggleAntigen(a, e.target.checked)}
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{t(`antigen.${a}`)}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      </div>
    </div>
  );

  return (
    <div
      role="group"
      aria-labelledby={ids.title}
      onKeyDown={onKeyDown}
      className="@container rounded-md border border-line-strong bg-surface p-3 md:p-4"
    >
      <h3 id={ids.title} className="mb-2 font-semibold text-ink">
        {mode === 'add' ? t('records.editor.addTitle') : t('records.editor.editTitle')}
      </h3>

      {record.meta.origin === 'extracted' && (record.meta.extracted_text || record.original_date_text) && (
        <dl className="mb-3 grid gap-x-4 gap-y-1 text-[15px] leading-snug @md:grid-cols-[auto_minmax(0,1fr)]">
          {record.meta.extracted_text && (
            <>
              <dt className="text-ink-muted">{t('records.details.extractedText')}</dt>
              <dd className="font-semibold text-ink [overflow-wrap:anywhere]">{record.meta.extracted_text}</dd>
            </>
          )}
          {record.original_date_text && (
            <>
              <dt className="text-ink-muted">{t('records.details.originalDate')}</dt>
              <dd className="font-semibold text-ink">{record.original_date_text}</dd>
            </>
          )}
        </dl>
      )}

      {hasImage ? (
        <div className="grid gap-3 @3xl:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] @3xl:gap-4">
          <RecordImageViewer imageId={record.meta.image_id} page={record.source_page} region={record.meta.region} />
          {fields}
        </div>
      ) : (
        fields
      )}

      {(errors.category || errors.date) && (
        <div className="mt-3">
          <FieldError id={`${base}-summary`}>{t('records.editor.errors.summary')}</FieldError>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" onClick={save}>
          {mode === 'add' ? t('records.editor.add') : t('records.editor.save')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t('records.editor.cancel')}
        </Button>
      </div>
    </div>
  );
}
