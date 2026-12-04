import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import deCH from './locales/de-CH.json';
import frCH from './locales/fr-CH.json';
import enCH from './locales/en-CH.json';
import { readPreference, writePreference } from '../lib/security/preferences';
import type { ApiLang } from '../types/api';

export const SUPPORTED_LOCALES = ['de-CH', 'fr-CH', 'en-CH'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'de-CH';

/** Short label on the language switcher and the key of the native language name in `language.*`. */
export const LOCALE_SHORT: Record<Locale, 'de' | 'fr' | 'en'> = { 'de-CH': 'de', 'fr-CH': 'fr', 'en-CH': 'en' };

/** The backend's `language` field for each UI locale (contract: de | fr | en | it). */
export const LOCALE_TO_API: Record<Locale, ApiLang> = { 'de-CH': 'de', 'fr-CH': 'fr', 'en-CH': 'en' };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

function initialLocale(): Locale {
  const stored = readPreference('vaxguide.language');
  return isLocale(stored) ? stored : DEFAULT_LOCALE;
}

void i18n.use(initReactI18next).init({
  resources: {
    'de-CH': { translation: deCH },
    'fr-CH': { translation: frCH },
    'en-CH': { translation: enCH },
  },
  lng: initialLocale(),
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: [...SUPPORTED_LOCALES],
  load: 'currentOnly',
  interpolation: { escapeValue: false }, // React escapes already.
  returnNull: false,
  initAsync: false,
  showSupportNotice: false, // no promotional console line
});

function syncDocument(lng: string) {
  if (typeof document !== 'undefined') document.documentElement.lang = lng;
}
syncDocument(i18n.language);

i18n.on('languageChanged', (lng) => {
  syncDocument(lng);
  if (isLocale(lng)) writePreference('vaxguide.language', lng);
});

/** Switches the interface language. Assessment state lives in React state and is not touched. */
export function setLocale(locale: Locale): Promise<unknown> {
  return i18n.changeLanguage(locale);
}

export function currentLocale(): Locale {
  return isLocale(i18n.language) ? i18n.language : DEFAULT_LOCALE;
}

export default i18n;
