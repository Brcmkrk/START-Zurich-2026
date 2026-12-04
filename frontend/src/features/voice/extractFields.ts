import deCH from '../../i18n/locales/de-CH.json';
import frCH from '../../i18n/locales/fr-CH.json';
import enCH from '../../i18n/locales/en-CH.json';
import { CANTON_CODES, REFERENCE_DATE, type CantonCode } from '../../lib/config';
import { isAfter, isIsoDate } from '../../lib/date';
import type { VaccineId } from '../../types/api';
import type { AssessmentFormValues } from '../assessment/schema';

/**
 * Reads form facts out of one spoken or typed sentence, on this device, with fixed patterns (no model, no network).
 * It only transcribes what the person said into form fields: it never decides anything medical. The pharmacist sees
 * every recognised field and applies them with a button; nothing is filled silently.
 *
 * Ported from the legacy applyVoiceTranscript (canton, pregnancy, immunodeficiency) and extended with age, date of
 * birth and requested vaccines. Two legacy behaviours were changed on purpose:
 *  - canton codes only count as standalone upper-case tokens ("ZH"), so English "so" or "be" is not Solothurn/Bern;
 *  - a mentioned immunodeficiency is no longer guessed as "moderate": the degree is set only if it is said
 *    ("schwere Immunschwäche"), a negation sets "none", otherwise the pharmacist is asked to choose.
 */

export interface VoiceExtraction {
  /** Only the fields that were recognised. */
  values: Partial<AssessmentFormValues>;
  /** Immunodeficiency was mentioned without a degree: the pharmacist has to choose it in the form. */
  immunodeficiencyMentioned: boolean;
}

/** Lower case, accents removed, typographic apostrophes unified: "Zürich" and "zurich" compare equal. */
function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[’`´]/g, "'")
    .toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const NOT_LETTER_BEFORE = '(?<![\\p{L}\\p{N}])';
const NOT_LETTER_AFTER = '(?![\\p{L}\\p{N}])';

// ---------------------------------------------------------------- canton

interface CantonPattern {
  code: CantonCode;
  name: string;
}

/** Canton names from the three locale files, longest first so "Basel-Stadt" wins over a shorter name. */
const CANTON_NAMES: CantonPattern[] = (() => {
  const seen = new Set<string>();
  const list: CantonPattern[] = [];
  for (const bundle of [deCH, frCH, enCH]) {
    const names = bundle.cantons as Record<string, string>;
    for (const code of CANTON_CODES) {
      const name = names[code];
      if (!name) continue;
      const key = `${code}:${normalise(name)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ code, name: normalise(name) });
    }
  }
  return list.sort((a, b) => b.name.length - a.name.length);
})();

const CANTON_CODE_RE = new RegExp(`${NOT_LETTER_BEFORE}(${CANTON_CODES.join('|')})${NOT_LETTER_AFTER}`, 'u');
const CANTON_NAME_RES = CANTON_NAMES.map(
  ({ code, name }) => [code, new RegExp(`${NOT_LETTER_BEFORE}${escapeRegExp(name)}${NOT_LETTER_AFTER}`, 'u')] as const,
);

/** The canton mentioned first. `original` and `text` have the same length up to accents, so positions compare. */
function findCanton(original: string, text: string): CantonCode | undefined {
  let best: { code: CantonCode; index: number } | undefined;
  for (const [code, re] of CANTON_NAME_RES) {
    const m = re.exec(text);
    if (m && (!best || m.index < best.index)) best = { code, index: m.index };
  }
  // Codes are matched case-sensitively on the original text: only a typed or transcribed "ZH", never "zh" or "so".
  const m = CANTON_CODE_RE.exec(original);
  if (m?.[1] && (!best || m.index < best.index)) best = { code: m[1] as CantonCode, index: m.index };
  return best?.code;
}

// ---------------------------------------------------------------- age and date of birth

const AGE_PATTERNS: RegExp[] = [
  // 70 Jahre (alt), 70-jährig, 70 J. — not "vor 2 Jahren" ("jahre" must not be followed by a letter), "seit 2 Jahre",
  // "2 Jahre her".
  /(?<!(?:vor|seit)\s{1,3})(?<![\p{L}\p{N}])(\d{1,3})\s*-?\s*(?:jahre|jahrig\p{L}*|j\.)(?![\p{L}])(?!\s*(?:her|zuvor)(?![\p{L}]))/u,
  // 70 ans — but not "il y a 2 ans" / "depuis 2 ans".
  /(?<!(?:il y a|depuis)\s{1,3})(?<![\p{L}\p{N}])(\d{1,3})\s*ans(?![\p{L}])/u,
  // 70 years (old), 70-year-old — but not "2 years ago" / "for 2 years".
  /(?<!for\s{1,3})(?<![\p{L}\p{N}])(\d{1,3})\s*-?\s*(?:years?|yrs?)(?![\p{L}])(?!\s*ago(?![\p{L}]))/u,
  // Alter 70, âge 70, age 70, aged 70
  /(?<![\p{L}])(?:alter|age|aged)\s*:?\s*(\d{1,3})(?![\p{N}])/u,
];

function findAge(text: string): string | undefined {
  for (const re of AGE_PATTERNS) {
    const m = re.exec(text);
    const n = m?.[1] ? Number(m[1]) : NaN;
    if (Number.isInteger(n) && n >= 0 && n <= 120) return String(n);
  }
  return undefined;
}

/** "geboren am 12.3.1955", "née le 12/03/1955", "born 12.03.1955" (day first, as written in Switzerland). */
const BIRTH_RE =
  /(?<![\p{L}])(?:geboren|geb\.|nee?|born)\s*(?:am|le|on)?\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?![\p{N}])/u;

function findBirthDate(text: string): string | undefined {
  const m = BIRTH_RE.exec(text);
  if (!m?.[1] || !m[2] || !m[3]) return undefined;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isIsoDate(iso) && !isAfter(iso, REFERENCE_DATE) ? iso : undefined;
}

// ---------------------------------------------------------------- vaccines

/** Words in German, French and English (after accents are removed). A word may continue: "Grippeimpfung". */
const VACCINE_WORDS: Record<VaccineId, string[]> = {
  influenza: ['grippe', 'influenza', `flu${NOT_LETTER_AFTER}`],
  covid19: ['covid', 'corona', 'sars-cov'],
  tbe: ['fsme', 'zecken', `tbe${NOT_LETTER_AFTER}`, `meve${NOT_LETTER_AFTER}`, 'tique', `tick(?:s|-borne)?${NOT_LETTER_AFTER}`],
  herpes_zoster: ['gurtelrose', 'zoster', `zona${NOT_LETTER_AFTER}`, 'shingles'],
  dtp_booster: [
    'tetanus',
    'tetanos',
    'starrkrampf',
    'diphther',
    'diphter',
    'pertussis',
    'keuchhusten',
    'coqueluche',
    'whooping',
    `dtpa?${NOT_LETTER_AFTER}`,
  ],
  pneumococcal: ['pneumokokk', 'pneumocoq', 'pneumococc'],
  meningococcal_acwy: ['meningokokk', 'meningocoq', 'meningococc'],
  rsv: [`rsv${NOT_LETTER_AFTER}`, `vrs${NOT_LETTER_AFTER}`, 'syncytial', 'synzytial'],
};

const VACCINE_RES = (Object.entries(VACCINE_WORDS) as [VaccineId, string[]][]).map(
  ([id, words]) => [id, new RegExp(`${NOT_LETTER_BEFORE}(?:${words.join('|')})`, 'u')] as const,
);

function findVaccines(text: string): VaccineId[] {
  return VACCINE_RES.filter(([, re]) => re.test(text)).map(([id]) => id);
}

// ---------------------------------------------------------------- yes / no facts

const NEGATION_BEFORE = /(?:^|[^\p{L}])(?:nicht|kein\p{L}*|pas|not|no|non|never|nie|jamais|isn't|isnt|n'est)(?:[^\p{L}]+\p{L}+){0,2}[^\p{L}]*$/u;
const NEGATION_AFTER = /^[^\p{L}]*(?:nein|no|non|keine?|aucune?)(?![\p{L}])/u;

/** True if the words just before (up to three) or right after the match negate it. */
function isNegated(text: string, index: number, length: number): boolean {
  const before = text.slice(Math.max(0, index - 40), index);
  const after = text.slice(index + length, index + length + 12);
  return NEGATION_BEFORE.test(before) || NEGATION_AFTER.test(after);
}

const PREGNANT_RE = /(?<![\p{L}])(?:schwanger\p{L}*|enceinte|grossesse|pregnan\p{L}*)/u;

function findPregnant(text: string): 'yes' | 'no' | undefined {
  const m = PREGNANT_RE.exec(text);
  if (!m) return undefined;
  return isNegated(text, m.index, m[0].length) ? 'no' : 'yes';
}

const IMMUNO_RE =
  /(?<![\p{L}])(?:immunschwach\p{L}*|immundefizi\p{L}*|immunsupprim\p{L}*|immunodefici\p{L}*|immunodepri\p{L}*|immunocompromis\p{L}*|immunosuppr\p{L}*|immune deficiency|immunodeficiency)/u;
const SEVERE_RE = /(?<![\p{L}])(?:schwer\p{L}*|severe\p{L}*|grave\p{L}*|ausgepragt\p{L}*)/u;
const MODERATE_RE = /(?<![\p{L}])(?:mittel\p{L}*|moderat\p{L}*|modere\p{L}*)/u;

function findImmunodeficiency(text: string): { value?: 'none' | 'moderate' | 'severe'; mentioned: boolean } {
  const m = IMMUNO_RE.exec(text);
  if (!m) return { mentioned: false };
  if (isNegated(text, m.index, m[0].length)) return { value: 'none', mentioned: true };
  // The degree must be said close to the mention (same short phrase), otherwise it is left to the pharmacist.
  const near = text.slice(Math.max(0, m.index - 25), m.index + m[0].length + 25);
  if (SEVERE_RE.test(near)) return { value: 'severe', mentioned: true };
  if (MODERATE_RE.test(near)) return { value: 'moderate', mentioned: true };
  return { mentioned: true };
}

// ---------------------------------------------------------------- entry point

export function extractFields(sentence: string): VoiceExtraction {
  const text = normalise(sentence);
  const values: Partial<AssessmentFormValues> = {};

  const canton = findCanton(sentence, text);
  if (canton) values.canton = canton;

  const birthDate = findBirthDate(text);
  if (birthDate) values.birthDate = birthDate;
  const age = findAge(text);
  if (age !== undefined) values.ageYears = age;

  const pregnant = findPregnant(text);
  if (pregnant) values.pregnant = pregnant;

  const immuno = findImmunodeficiency(text);
  if (immuno.value) values.immunodeficiency = immuno.value;

  const vaccines = findVaccines(text);
  if (vaccines.length > 0) values.vaccines = vaccines;

  return { values, immunodeficiencyMentioned: immuno.mentioned && !immuno.value };
}

/** True if at least one field was recognised. */
export function hasFields(extraction: VoiceExtraction): boolean {
  return Object.keys(extraction.values).length > 0;
}
