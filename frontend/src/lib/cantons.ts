import deCH from '../i18n/locales/de-CH.json';
import frCH from '../i18n/locales/fr-CH.json';
import enCH from '../i18n/locales/en-CH.json';
import { CANTON_CODES, type CantonCode } from './config';

/**
 * The 26 cantons with their names in every UI language, for display and for searching across languages
 * ("Genève", "Genf" and "GE" all find the same canton). The names come from the locale files (`cantons.*`), so
 * there is one source; the stable identifier is always the two-letter code.
 */

export type CantonLang = 'de' | 'fr' | 'en';

export interface CantonEntry {
  code: CantonCode;
  name: Record<CantonLang, string>;
}

export const CANTONS: readonly CantonEntry[] = CANTON_CODES.map((code) => ({
  code,
  name: { de: deCH.cantons[code], fr: frCH.cantons[code], en: enCH.cantons[code] },
}));

const BY_CODE = new Map(CANTONS.map((c) => [c.code, c]));

function langOf(locale: string): CantonLang {
  const l = locale.toLowerCase();
  if (l.startsWith('fr')) return 'fr';
  if (l.startsWith('en')) return 'en';
  return 'de';
}

export function isCantonCode(value: unknown): value is CantonCode {
  return typeof value === 'string' && BY_CODE.has(value as CantonCode);
}

/** The canton's name in the UI language (falls back to the code for an unknown code). */
export function cantonName(code: CantonCode, locale: string): string {
  return BY_CODE.get(code)?.name[langOf(locale)] ?? code;
}

/** Lower case without accents: "Genève" -> "geneve", "Graubünden" -> "graubunden". */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

/**
 * Codes matching `query` on the code or on any language's name, case and accent insensitive, ordered by the
 * localized name. An exact code match ("ge") comes first. An empty query returns all 26.
 */
export function searchCantons(query: string, locale: string): CantonCode[] {
  const lang = langOf(locale);
  const q = fold(query);
  const collator = new Intl.Collator(locale, { sensitivity: 'base' });
  const byName = (a: CantonEntry, b: CantonEntry) => collator.compare(a.name[lang], b.name[lang]);

  if (!q) return [...CANTONS].sort(byName).map((c) => c.code);

  const exact = CANTONS.filter((c) => c.code.toLowerCase() === q);
  const rest = CANTONS.filter(
    (c) =>
      c.code.toLowerCase() !== q &&
      (c.code.toLowerCase().startsWith(q) || Object.values(c.name).some((n) => fold(n).includes(q))),
  ).sort(byName);
  return [...exact, ...rest].map((c) => c.code);
}
