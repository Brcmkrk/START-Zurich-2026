import { useTranslation } from 'react-i18next';
import { cx } from '../ui/cx';
import { LOCALE_SHORT, SUPPORTED_LOCALES, currentLocale, isLocale, setLocale } from '../../i18n';

/**
 * DE / FR / EN. Switching only changes the interface language: the assessment lives in React state and is
 * kept. Each button carries its own `lang`, so screen readers pronounce the native name correctly.
 */
export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const active = isLocale(i18n.language) ? i18n.language : currentLocale();

  return (
    <div role="group" aria-label={t('language.label')} className="inline-flex rounded-sm border border-line-strong bg-surface p-0.5">
      {SUPPORTED_LOCALES.map((locale) => {
        const short = LOCALE_SHORT[locale];
        const code = short.toUpperCase();
        const pressed = active === locale;
        return (
          <button
            key={locale}
            type="button"
            lang={locale}
            aria-pressed={pressed}
            // Starts with the visible code, then the native name (WCAG 2.5.3 Label in Name). Not in parentheses:
            // assistive tech and axe drop parenthetical text when matching the visible label.
            aria-label={`${code} – ${t(`language.${short}`)}`}
            onClick={() => {
              if (!pressed) void setLocale(locale);
            }}
            className={cx(
              'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[3px] px-2.5 text-[15px] font-bold leading-none',
              pressed ? 'bg-primary text-white' : 'text-ink hover:bg-page',
            )}
          >
            {code}
          </button>
        );
      })}
    </div>
  );
}
