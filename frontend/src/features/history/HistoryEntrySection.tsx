import { useCallback, useId, useState, type JSX } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Alert, ChoiceGroup, Disclosure } from '../../components/ui';
import type { BookletExtraction } from '../../lib/api/bookletReader';
import { fieldDomId } from '../assessment/factMapping';
import { HISTORY_ENTRY_MODES, HISTORY_STATUSES } from '../assessment/model';
import type { AssessmentFormValues } from '../assessment/schema';
import { BookletUpload } from '../booklet/BookletUpload';
import { ExtractionPanel } from '../booklet/ExtractionPanel';
import { RecordsTable } from '../records/RecordsTable';

interface Applied {
  records: number;
  replaced: number;
  birthDatePrefilled: boolean;
  /** The booklet's birth date as written, when it is not an exact date (never turned into one). */
  inexactBirthDate: string | null;
}

/**
 * Section 1, vaccination history: how the history is given (booklet upload, manual entry, or no record available)
 * and how complete it is. Neither choice is forced: manual entry stays possible while the booklet reader is
 * unavailable, and an incomplete history never blocks the assessment. An empty booklet page is never taken to mean
 * "not vaccinated", and an incomplete booklet is never treated as a complete history.
 */
export function HistoryEntrySection(): JSX.Element {
  const { t } = useTranslation();
  const baseId = useId();
  const { control, getValues, setValue } = useFormContext<AssessmentFormValues>();
  const mode = useWatch({ control, name: 'historyMode' });
  const [applied, setApplied] = useState<Applied | null>(null);

  const modeOptions = HISTORY_ENTRY_MODES.map((m) => ({ value: m, label: t(`history.modes.${m}`) }));
  const statusOptions = HISTORY_STATUSES.map((s) => ({ value: s, label: t(`history.completeness.${s}`) }));

  const onExtracted = useCallback(
    (result: BookletExtraction) => {
      const current = getValues('records');
      const kept = current.filter((r) => r.meta.origin !== 'extracted');
      const replaced = current.length - kept.length;
      // Extracted records first (page order from the reader), manual records keep their place after them.
      setValue('records', [...result.records, ...kept], { shouldDirty: true });
      setValue('notes', result.notes, { shouldDirty: true });

      let birthDatePrefilled = false;
      let inexactBirthDate: string | null = null;
      const birth = result.birth_date;
      if (birth) {
        if (birth.precision === 'exact' && birth.value) {
          if (!getValues('birthDate').trim()) {
            setValue('birthDate', birth.value, { shouldDirty: true });
            setValue('birthDateSource', 'booklet', { shouldDirty: true });
            setValue('birthDateConfirmed', false, { shouldDirty: true });
            birthDatePrefilled = true;
          }
        } else {
          inexactBirthDate = birth.original_text;
        }
      }
      setApplied({ records: result.records.length, replaced, birthDatePrefilled, inexactBirthDate });
    },
    [getValues, setValue],
  );

  return (
    <div className="space-y-5">
      <div id={fieldDomId('historyMode')}>
        <Controller
          control={control}
          name="historyMode"
          render={({ field, fieldState }) => (
            <ChoiceGroup
              name={field.name}
              legend={t('history.modeLegend')}
              hint={t('history.modeHint')}
              error={fieldState.error?.message ? t(fieldState.error.message) : undefined}
              options={modeOptions}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
      </div>

      {mode === 'upload' && (
        <section aria-labelledby={`${baseId}-upload`} className="space-y-4">
          <h3 id={`${baseId}-upload`} className="text-lg font-semibold leading-tight text-ink">
            {t('history.uploadHeading')}
          </h3>
          <BookletUpload />
          <ExtractionPanel onExtracted={onExtracted} />
          {applied && (
            <Alert tone="info">
              {applied.replaced > 0 && <p>{t('history.appliedReplaced', { count: applied.replaced })}</p>}
              {applied.birthDatePrefilled && <p>{t('history.birthDatePrefilled')}</p>}
              {applied.inexactBirthDate !== null && (
                <p className="break-words">{t('history.birthDateInexact', { text: applied.inexactBirthDate })}</p>
              )}
              {applied.replaced === 0 && !applied.birthDatePrefilled && applied.inexactBirthDate === null && (
                <p>{t('history.appliedNew', { count: applied.records })}</p>
              )}
            </Alert>
          )}
          <Disclosure
            id={`${baseId}-manual`}
            showLabel={t('history.manualAlsoShow')}
            hideLabel={t('history.manualAlsoHide')}
          >
            <RecordsTable variant="manual" />
          </Disclosure>
        </section>
      )}

      {mode === 'manual' && (
        <section aria-labelledby={`${baseId}-manual-heading`} className="space-y-3">
          <h3 id={`${baseId}-manual-heading`} className="text-lg font-semibold leading-tight text-ink">
            {t('history.manualHeading')}
          </h3>
          <RecordsTable variant="manual" />
        </section>
      )}

      {mode === 'unavailable' && <Alert tone="info">{t('history.unavailableInfo')}</Alert>}

      <div id={fieldDomId('historyStatus')}>
        <Controller
          control={control}
          name="historyStatus"
          render={({ field, fieldState }) => (
            <ChoiceGroup
              name={field.name}
              legend={t('history.completenessLegend')}
              hint={t('history.completenessHint')}
              error={fieldState.error?.message ? t(fieldState.error.message) : undefined}
              options={statusOptions}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
      </div>
    </div>
  );
}
