import { useTranslation } from 'react-i18next';
import { Button, Panel } from '../../../components/ui';
import { CANTON_CODES, type CantonCode } from '../../../lib/config';
import { currentLocale, setLocale, SUPPORTED_LOCALES, type Locale } from '../../../i18n';
import type { AssessmentControls, AssessmentPatch } from '../../assessment/controls';
import type { AssessmentResult } from '../types';

const AGE_OPTIONS = ['40', '55', '65', '70'] as const;
const PREGNANCY_OPTIONS = ['yes', 'no', 'unknown'] as const;
const IMMUNODEFICIENCY_OPTIONS = ['none', 'moderate', 'severe'] as const;

type Immunodeficiency = (typeof IMMUNODEFICIENCY_OPTIONS)[number];

export interface LiveFlipControlProps {
  result: AssessmentResult;
  controls: AssessmentControls;
  disabled: boolean;
  onBeforeFlip: (result: AssessmentResult) => void;
}

/** Small presenter control: one click changes a fictional fact, then the normal assessment request runs again. */
export function LiveFlipControl({ result, controls, disabled, onBeforeFlip }: LiveFlipControlProps) {
  const { t } = useTranslation();
  const values = controls.getValues();
  const locale = currentLocale();
  const age = result.input.ageYears === null ? values.ageYears : String(result.input.ageYears);

  function flip(patch: AssessmentPatch) {
    onBeforeFlip(result);
    controls.patch(patch);
    controls.resubmit();
  }

  function flipAge(nextAge: string) {
    // Clear a birth date so the form's consistency check does not reject the demo age preset.
    flip({ ageYears: nextAge, birthDate: '' });
  }

  function flipImmunodeficiency(value: Immunodeficiency) {
    if (value === 'none') flip({ safety: { immunodeficiency: 'no' }, immunodeficiencySeverity: '' });
    else flip({ safety: { immunodeficiency: 'yes' }, immunodeficiencySeverity: value });
  }

  return (
    <Panel as="section" title={t('results.flip.title')} headingLevel={3}>
      <div className="space-y-4">
        <p className="text-[15px] text-ink-muted">{t('results.flip.hint')}</p>

        <fieldset disabled={disabled} className="space-y-2">
          <legend className="font-semibold text-ink">{t('results.flip.age')}</legend>
          <div className="flex flex-wrap gap-2">
            {AGE_OPTIONS.map((option) => (
              <Button key={option} variant={age === option ? 'primary' : 'secondary'} onClick={() => flipAge(option)}>
                {option}
              </Button>
            ))}
          </div>
        </fieldset>

        <label className="block font-semibold text-ink">
          {t('results.flip.canton')}
          <select
            className="mt-1 block min-h-11 w-full rounded-sm border border-line-strong bg-surface px-3 py-2 font-normal text-ink"
            value={values.canton || result.input.canton}
            disabled={disabled}
            onChange={(event) => flip({ canton: event.target.value as CantonCode })}
          >
            {CANTON_CODES.map((code) => (
              <option key={code} value={code}>
                {t(`cantons.${code}`, { defaultValue: code })} ({code})
              </option>
            ))}
          </select>
        </label>

        <fieldset disabled={disabled} className="space-y-2">
          <legend className="font-semibold text-ink">{t('results.flip.pregnancy')}</legend>
          <div className="flex flex-wrap gap-2">
            {PREGNANCY_OPTIONS.map((option) => (
              <Button
                key={option}
                variant={values.safety.pregnancy === option ? 'primary' : 'secondary'}
                onClick={() => flip({ safety: { pregnancy: option } })}
              >
                {t(`results.flip.values.${option === 'yes' ? 'pregnant' : option === 'no' ? 'notPregnant' : 'unknown'}`)}
              </Button>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={disabled} className="space-y-2">
          <legend className="font-semibold text-ink">{t('results.flip.immunodeficiency')}</legend>
          <div className="flex flex-wrap gap-2">
            {IMMUNODEFICIENCY_OPTIONS.map((option) => (
              <Button
                key={option}
                variant={
                  (option === 'none' && values.safety.immunodeficiency === 'no') ||
                  (option !== 'none' && values.immunodeficiencySeverity === option)
                    ? 'primary'
                    : 'secondary'
                }
                onClick={() => flipImmunodeficiency(option)}
              >
                {t(`results.flip.values.${option}`)}
              </Button>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={disabled} className="space-y-2">
          <legend className="font-semibold text-ink">{t('results.flip.language')}</legend>
          <div className="flex flex-wrap gap-2">
            {SUPPORTED_LOCALES.map((option) => {
              const short = option.slice(0, 2) as 'de' | 'fr' | 'en';
              return (
                <Button
                  key={option}
                  variant={locale === option ? 'primary' : 'secondary'}
                  aria-pressed={locale === option}
                  onClick={() => {
                    onBeforeFlip(result);
                    void setLocale(option as Locale);
                  }}
                >
                  {t(`language.${short}`)}
                </Button>
              );
            })}
          </div>
        </fieldset>
      </div>
    </Panel>
  );
}
