import type { TFunction } from 'i18next';
import type { Dose } from '../../types/api';
import type { MetaLists } from './useMeta';

export type Lang = 'de' | 'fr' | 'en';

const LOCALE: Record<Lang, string> = { de: 'de-CH', fr: 'fr-CH', en: 'en-GB' };

/** 2026-12-05 -> 05.12.2026 (de, fr) or 5 Dec 2026 (en). Dates stay ISO strings everywhere else. */
export function fmtDate(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (lang === 'en')
    return date.toLocaleDateString(LOCALE.en, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  return date.toLocaleDateString(LOCALE[lang], {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** A fact's value in words; null is "open". */
export function factText(field: string, value: unknown, t: TFunction, lang: Lang, meta: MetaLists | undefined): string {
  if (value === null || value === undefined || value === '') return t('unknown');
  switch (field) {
    case 'age_years':
      return t('ageYears', { n: value });
    case 'birth_date':
    case 'due_date':
      return fmtDate(String(value), lang);
    case 'canton':
      return meta?.cantonName(String(value)) ?? String(value);
    case 'immunodeficiency':
      return value === true ? t('yes') : t(`imm.${String(value)}`);
    case 'injury':
      return t(`injury.${String(value)}`);
    case 'conditions': {
      const list = Array.isArray(value) ? (value as string[]) : [String(value)];
      if (!list.length) return t('imm.none');
      return list.map((c) => meta?.conditionLabel(c, lang) ?? c).join(', ');
    }
    case 'vaccines': {
      const list = value as string[];
      if (!list.length) return t('allVaccines');
      return list.map((v) => meta?.vaccineLabel(v, lang) ?? v).join(', ');
    }
    case 'history':
      return t('doses', { count: (value as Dose[]).length });
    case 'pregnancy_week':
      return String(value);
    default:
      if (typeof value === 'boolean') return value ? t('yes') : t('no');
      return String(value);
  }
}

/** A question field's fact name: history[0].confirmed -> "Frühere Impfungen". */
export function factName(field: string, t: TFunction): string {
  const key = /^history\[/.test(field) ? 'history' : field;
  return t(`fact.${key}`, { defaultValue: key });
}

/**
 * French puts a space before ? ! : ; and inside « », and the line must never break there. Swaps that space for a
 * narrow no-break space (U+202F), in the UI strings and in the engine's texts. Harmless for German and English.
 */
export function keepPunct(text: string): string {
  return text.replace(/ ([?!:;»])/g, '\u202f$1').replace(/« /g, '«\u202f');
}
