import { useCallback } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Check } from 'lucide-react';
import { Button, CheckboxGroup, DemoBadge, Disclosure, Field, FieldError, fieldDescribedBy, TextInput } from '../../components/ui';
import { DATASET_DATE, DEMO_ASSESSMENT_DATE, REFERENCE_DATE } from '../../lib/config';
import { formatIsoDate, isIsoDate } from '../../lib/date';
import { VACCINE_IDS } from '../../types/api';
import { VoicePanel } from '../voice/VoicePanel';
import { CantonCombobox } from './CantonCombobox';
import { errorText } from './errors';
import { fieldDomId } from './factMapping';
import type { AssessmentFormValues } from './schema';
import { applyVoiceFields, type VoiceFieldValues } from './voiceBridge';


/**
 * Section 3: the facts the assessment needs about the person and the visit, nothing more (no name, address,
 * insurance or ID numbers). Birth date or age; the pharmacy's canton (never derived from an address); the
 * assessment date, visible and editable. The backend decides which rules apply to that date.
 */
export function PatientSection() {
  const { t, i18n } = useTranslation();
  const {
    register,
    control,
    setValue,
    getValues,
    formState: { errors, isSubmitted },
  } = useFormContext<AssessmentFormValues>();
  const [birthDateSource, birthDateConfirmed, birthDate, assessmentDate] = useWatch({
    control,
    name: ['birthDateSource', 'birthDateConfirmed', 'birthDate', 'assessmentDate'],
  });

  const vaccineOptions = VACCINE_IDS.map((v) => ({ value: v, label: t(`vaccines.${v}`) }));
  const validate = isSubmitted;

  /** Voice input: only the fields the pharmacist confirmed in the voice panel. */
  const onVoiceFields = useCallback(
    (values: VoiceFieldValues) => applyVoiceFields(values, setValue, validate),
    [setValue, validate],
  );

  const setDate = (value: string) =>
    setValue('assessmentDate', value, { shouldDirty: true, shouldTouch: true, shouldValidate: validate });

  const confirmBirthDate = () => {
    setValue('birthDateConfirmed', true, { shouldDirty: true, shouldValidate: validate });
    setValue('birthDateSource', 'manual', { shouldDirty: true, shouldValidate: validate });
  };

  const cantonId = fieldDomId('canton');
  const birthId = fieldDomId('birthDate');
  const ageId = fieldDomId('ageYears');
  const dateId = fieldDomId('assessmentDate');
  const cantonError = errorText(t, errors.canton);
  const birthError = errorText(t, errors.birthDate);
  const ageError = errorText(t, errors.ageYears);
  const dateError = errorText(t, errors.assessmentDate);
  const unconfirmedBooklet = birthDateSource === 'booklet' && !birthDateConfirmed && birthDate.trim() !== '';
  const isDemoDate = assessmentDate === DEMO_ASSESSMENT_DATE;
  const maxBirth = isIsoDate(assessmentDate) ? assessmentDate : REFERENCE_DATE;

  return (
    <div className="space-y-5">
      {/* Optional and space-hungry: collapsed until the pharmacist wants it. */}
      <Disclosure id="patient-voice" showLabel={t('patient.voice.show')} hideLabel={t('patient.voice.hide')}>
        <VoicePanel onFields={onVoiceFields} />
      </Disclosure>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Field id={birthId} label={t('patient.birthDate.label')} hint={t('patient.birthDate.hint')} error={birthError}>
            <TextInput
              id={birthId}
              type="date"
              max={maxBirth}
              autoComplete="off"
              {...register('birthDate', {
                onChange: () => {
                  // A birth date typed or corrected by the pharmacist is the pharmacist's own entry.
                  if (getValues('birthDateSource') === 'booklet') {
                    setValue('birthDateSource', 'manual');
                    setValue('birthDateConfirmed', true);
                  }
                },
              })}
              invalid={Boolean(birthError)}
              aria-describedby={[
                fieldDescribedBy(birthId, { hint: true, error: birthError }),
                unconfirmedBooklet ? `${birthId}-booklet` : null,
              ]
                .filter(Boolean)
                .join(' ')}
            />
          </Field>
          {unconfirmedBooklet && (
            <div
              id={`${birthId}-booklet`}
              className="flex flex-wrap items-center gap-2 rounded-sm border border-warning/40 bg-warning-soft px-3 py-2 text-[15px] text-ink"
            >
              <span>{t('patient.birthDate.fromBooklet')}</span>
              <Button variant="secondary" icon={<Check aria-hidden="true" className="size-4" />} onClick={confirmBirthDate}>
                {t('patient.birthDate.confirm')}
              </Button>
            </div>
          )}
        </div>
        <Field id={ageId} label={t('patient.ageYears.label')} hint={t('patient.ageYears.hint')} error={ageError}>
          <TextInput
            id={ageId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            {...register('ageYears')}
            invalid={Boolean(ageError)}
            aria-describedby={fieldDescribedBy(ageId, { hint: true, error: ageError })}
          />
        </Field>
      </div>

      <Controller
        control={control}
        name="canton"
        render={({ field }) => (
          <Field id={cantonId} label={t('patient.canton.label')} hint={t('patient.canton.hint')} error={cantonError} required>
            <CantonCombobox
              ref={field.ref}
              id={cantonId}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              invalid={Boolean(cantonError)}
              required
              describedBy={fieldDescribedBy(cantonId, { hint: true, error: cantonError })}
            />
          </Field>
        )}
      />

      <div className="space-y-2">
        <Field id={dateId} label={t('patient.assessmentDate.label')} hint={t('patient.assessmentDate.hint')} error={dateError} required>
          <div className="flex flex-wrap items-center gap-2">
            <TextInput
              id={dateId}
              type="date"
              autoComplete="off"
              className="w-auto"
              {...register('assessmentDate')}
              invalid={Boolean(dateError)}
              aria-required="true"
              aria-describedby={[fieldDescribedBy(dateId, { hint: true, error: dateError }), `${dateId}-note`].filter(Boolean).join(' ')}
            />
            {isDemoDate && <DemoBadge label={t('patient.assessmentDate.demoBadge')} />}
          </div>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            icon={<CalendarDays aria-hidden="true" className="size-4" />}
            aria-pressed={assessmentDate === REFERENCE_DATE}
            onClick={() => setDate(REFERENCE_DATE)}
          >
            {t('patient.assessmentDate.caseDate', { date: formatIsoDate(REFERENCE_DATE, i18n.language) })}
          </Button>
          <Button
            variant="ghost"
            icon={<CalendarDays aria-hidden="true" className="size-4" />}
            aria-pressed={isDemoDate}
            onClick={() => setDate(DEMO_ASSESSMENT_DATE)}
          >
            {t('patient.assessmentDate.demoDate', { date: formatIsoDate(DEMO_ASSESSMENT_DATE, i18n.language) })}
          </Button>
        </div>
        <p id={`${dateId}-note`} className="text-[15px] leading-snug text-ink-muted">
          {t('patient.assessmentDate.note', {
            dataset: formatIsoDate(DATASET_DATE, i18n.language),
            framework: formatIsoDate(DEMO_ASSESSMENT_DATE, i18n.language),
          })}
          {/* Measured: the engine answers 422 for any other date than the case date (fixtures/recorded/date-2027). */}
          {isDemoDate && (
            <span className="mt-1 block font-semibold text-ink">
              {t('patient.assessmentDate.demoDateLimit', { date: formatIsoDate(REFERENCE_DATE, i18n.language, 'long') })}
            </span>
          )}
        </p>
      </div>

      <Controller
        control={control}
        name="vaccines"
        render={({ field, fieldState }) => {
          const error = errorText(t, fieldState.error);
          return (
            <div id={fieldDomId('vaccines')}>
              <CheckboxGroup
                name={field.name}
                legend={t('patient.vaccines.legend')}
                hint={t('patient.vaccines.hint')}
                options={vaccineOptions}
                value={field.value}
                onChange={field.onChange}
              />
              {error && (
                <div className="mt-1.5">
                  <FieldError id={`${fieldDomId('vaccines')}-error`}>{error}</FieldError>
                </div>
              )}
            </div>
          );
        }}
      />
    </div>
  );
}
