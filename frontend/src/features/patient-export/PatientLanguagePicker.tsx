import { useTranslation } from 'react-i18next';
import { ChoiceGroup } from '../../components/ui';
import { isLocale, SUPPORTED_LOCALES, type Locale } from '../../i18n';

const NATIVE_NAME_KEY: Record<Locale, string> = {
  'de-CH': 'language.de',
  'fr-CH': 'language.fr',
  'en-CH': 'language.en',
};

/**
 * Language of the patient explanation only. It is independent of the interface language: the pharmacist keeps
 * working in their language while the patient reads Deutsch, Français or English. Language names are shown in
 * their own language, as in the main language switcher.
 */
export function PatientLanguagePicker({ value, onChange }: { value: Locale; onChange: (locale: Locale) => void }) {
  const { t } = useTranslation();
  return (
    <ChoiceGroup
      name="patient-language"
      legend={t('patientInfo.languageLabel')}
      hint={t('patientInfo.languageHint')}
      options={SUPPORTED_LOCALES.map((l) => ({ value: l, label: t(NATIVE_NAME_KEY[l]) }))}
      value={value}
      onChange={(v) => {
        if (isLocale(v)) onChange(v);
      }}
    />
  );
}
