import { useRef } from 'react';
import { useFieldArray, useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Plus, Trash } from 'lucide-react';
import { Button, Field, fieldDescribedBy, FormSection, Select, StatusBadge, TextInput } from '../../components/ui';
import { REFERENCE_DATE } from '../../lib/config';
import { VACCINE_IDS } from '../../types/api';
import { BookletPanel } from '../booklet/BookletPanel';
import { errorText } from './errors';
import { fieldDomId } from './factMapping';
import { DOSE_SOURCES, emptyDose, type AssessmentFormValues, type DoseFormValues } from './schema';

export const HISTORY_SECTION_ID = 'assessment-history';

/** Step 2: doses already given, typed in or taken over from the booklet reader after confirmation. */
export function HistorySection() {
  const { t } = useTranslation();
  const {
    control,
    register,
    formState: { errors },
  } = useFormContext<AssessmentFormValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'history' });
  const addRef = useRef<HTMLButtonElement>(null);

  const vaccineOptions = VACCINE_IDS.map((v) => ({ value: v, label: t(`vaccines.${v}`) }));
  const sourceOptions = DOSE_SOURCES.map((s) => ({ value: s, label: t(`history.sources.${s}`) }));

  function addFromBooklet(doses: DoseFormValues[]) {
    if (doses.length > 0) append(doses, { shouldFocus: false });
  }

  function removeRow(index: number) {
    remove(index);
    addRef.current?.focus();
  }

  return (
    <FormSection id={HISTORY_SECTION_ID} step={2} title={t('history.title')} description={t('history.description')}>
      <div className="space-y-5">
        <BookletPanel onConfirm={addFromBooklet} />

        {fields.length === 0 ? (
          <p className="text-ink-muted">{t('history.empty')}</p>
        ) : (
          <ol className="space-y-3">
            {fields.map((f, i) => {
              const vaccineId = fieldDomId(`history.${i}.vaccine`);
              const dateId = fieldDomId(`history.${i}.date`);
              const sourceId = fieldDomId(`history.${i}.source`);
              const rowErrors = errors.history?.[i];
              const vaccineError = errorText(t, rowErrors?.vaccine);
              const dateError = errorText(t, rowErrors?.date);
              const sourceError = errorText(t, rowErrors?.source);
              // A component read from a booklet (for example dTpa or PCV20) is kept as written, not mapped.
              const options =
                f.vaccine && !(VACCINE_IDS as readonly string[]).includes(f.vaccine)
                  ? [{ value: f.vaccine, label: t('history.otherVaccine', { value: f.vaccine }) }, ...vaccineOptions]
                  : vaccineOptions;
              const product = f.product?.trim();

              return (
                <li key={f.id}>
                  <fieldset className="min-w-0 rounded-md border border-line p-3 sm:p-4">
                    <legend className="px-1 font-semibold text-ink">{t('history.entry', { index: i + 1 })}</legend>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field id={vaccineId} label={t('history.vaccine')} error={vaccineError}>
                        <Select
                          id={vaccineId}
                          {...register(`history.${i}.vaccine`)}
                          placeholder={t('history.vaccinePlaceholder')}
                          options={options}
                          invalid={Boolean(vaccineError)}
                          aria-describedby={fieldDescribedBy(vaccineId, { error: vaccineError })}
                        />
                      </Field>
                      <Field id={dateId} label={t('history.date')} error={dateError}>
                        <TextInput
                          id={dateId}
                          type="date"
                          max={REFERENCE_DATE}
                          autoComplete="off"
                          {...register(`history.${i}.date`)}
                          invalid={Boolean(dateError)}
                          aria-describedby={fieldDescribedBy(dateId, { error: dateError })}
                        />
                      </Field>
                      <Field id={sourceId} label={t('history.source')} error={sourceError}>
                        <Select
                          id={sourceId}
                          {...register(`history.${i}.source`)}
                          options={sourceOptions}
                          invalid={Boolean(sourceError)}
                          aria-describedby={fieldDescribedBy(sourceId, { error: sourceError })}
                        />
                      </Field>
                    </div>
                    {(product || f.confirmed === false) && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-[15px]">
                        {product && <span className="text-ink-muted">{t('history.product', { product })}</span>}
                        {f.confirmed === false && <StatusBadge tone="warning">{t('history.unconfirmed')}</StatusBadge>}
                      </div>
                    )}
                    <div className="mt-3">
                      <Button
                        variant="ghost"
                        icon={<Trash aria-hidden="true" className="size-5" />}
                        onClick={() => removeRow(i)}
                      >
                        {t('history.remove', { index: i + 1 })}
                      </Button>
                    </div>
                  </fieldset>
                </li>
              );
            })}
          </ol>
        )}

        <Button ref={addRef} variant="secondary" icon={<Plus aria-hidden="true" className="size-5" />} onClick={() => append(emptyDose())}>
          {t('history.add')}
        </Button>
      </div>
    </FormSection>
  );
}
