import { useCallback, useMemo } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import {
  CheckboxGroup,
  ChoiceGroup,
  Field,
  FieldError,
  fieldDescribedBy,
  FormSection,
  Select,
  TextInput,
} from '../../components/ui';
import { CANTON_CODES, REFERENCE_DATE } from '../../lib/config';
import { VACCINE_IDS } from '../../types/api';
import { VoicePanel } from '../voice/VoicePanel';
import { errorText } from './errors';
import { fieldDomId } from './factMapping';
import { IMMUNODEFICIENCY_CHOICES, TRI_STATE, type AssessmentFormValues } from './schema';

export const PATIENT_SECTION_ID = 'assessment-patient';

/** Step 1: facts about the person. "Unknown" is a real answer: the engine asks back only if it matters. */
export function PatientSection() {
  const { t, i18n } = useTranslation();
  const {
    register,
    control,
    setValue,
    getValues,
    formState: { errors, isSubmitted },
  } = useFormContext<AssessmentFormValues>();

  const cantonOptions = useMemo(() => {
    const collator = new Intl.Collator(i18n.language);
    return CANTON_CODES.map((code) => ({ value: code, label: `${t(`cantons.${code}`)} (${code})` })).sort((a, b) =>
      collator.compare(a.label, b.label),
    );
  }, [t, i18n.language]);

  const triOptions = TRI_STATE.map((v) => ({ value: v, label: t(`common.${v}`) }));
  const immunoOptions = IMMUNODEFICIENCY_CHOICES.map((v) => ({
    value: v,
    label: v === 'unknown' ? t('common.unknown') : t(`patient.immunodeficiency.${v}`),
  }));
  const vaccineOptions = VACCINE_IDS.map((v) => ({ value: v, label: t(`vaccines.${v}`) }));

  /** Voice input: only the fields the pharmacist confirmed in the voice panel. */
  const applyVoiceFields = useCallback(
    (values: Partial<AssessmentFormValues>) => {
      const options = { shouldDirty: true, shouldTouch: true, shouldValidate: isSubmitted };
      for (const [key, value] of Object.entries(values) as [keyof AssessmentFormValues, unknown][]) {
        if (value === undefined) continue;
        if (key === 'history' && Array.isArray(value)) {
          setValue('history', [...getValues('history'), ...(value as AssessmentFormValues['history'])], options);
        } else {
          setValue(key, value as never, options);
        }
      }
    },
    [setValue, getValues, isSubmitted],
  );

  const cantonId = fieldDomId('canton');
  const birthId = fieldDomId('birthDate');
  const ageId = fieldDomId('ageYears');
  const cantonError = errorText(t, errors.canton);
  const birthError = errorText(t, errors.birthDate);
  const ageError = errorText(t, errors.ageYears);

  return (
    <FormSection id={PATIENT_SECTION_ID} step={1} title={t('patient.title')} description={t('patient.description')}>
      <div className="space-y-5">
        <VoicePanel onFields={applyVoiceFields} />

        <Field id={cantonId} label={t('patient.canton.label')} hint={t('patient.canton.hint')} error={cantonError} required>
          <Select
            id={cantonId}
            {...register('canton')}
            placeholder={t('patient.canton.placeholder')}
            options={cantonOptions}
            invalid={Boolean(cantonError)}
            aria-required="true"
            aria-describedby={fieldDescribedBy(cantonId, { hint: true, error: cantonError })}
          />
        </Field>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field id={birthId} label={t('patient.birthDate.label')} hint={t('patient.birthDate.hint')} error={birthError}>
            <TextInput
              id={birthId}
              type="date"
              max={REFERENCE_DATE}
              autoComplete="off"
              {...register('birthDate')}
              invalid={Boolean(birthError)}
              aria-describedby={fieldDescribedBy(birthId, { hint: true, error: birthError })}
            />
          </Field>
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
          name="pregnant"
          render={({ field, fieldState }) => (
            <div id={fieldDomId('pregnant')}>
              <ChoiceGroup
                name={field.name}
                legend={t('patient.pregnant.legend')}
                options={triOptions}
                value={field.value}
                onChange={field.onChange}
                error={errorText(t, fieldState.error)}
              />
            </div>
          )}
        />

        <Controller
          control={control}
          name="immunodeficiency"
          render={({ field, fieldState }) => (
            <div id={fieldDomId('immunodeficiency')}>
              <ChoiceGroup
                name={field.name}
                legend={t('patient.immunodeficiency.legend')}
                options={immunoOptions}
                value={field.value}
                onChange={field.onChange}
                error={errorText(t, fieldState.error)}
              />
            </div>
          )}
        />

        <Controller
          control={control}
          name="recordAvailable"
          render={({ field, fieldState }) => (
            <div id={fieldDomId('recordAvailable')}>
              <ChoiceGroup
                name={field.name}
                legend={t('patient.recordAvailable.legend')}
                hint={t('patient.recordAvailable.hint')}
                options={triOptions}
                value={field.value}
                onChange={field.onChange}
                error={errorText(t, fieldState.error)}
              />
            </div>
          )}
        />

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
    </FormSection>
  );
}
