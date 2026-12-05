import { afterEach, describe, expect, it } from 'vitest';
import i18n, { setLocale, SUPPORTED_LOCALES } from '../i18n';
import {
  buildExplanation,
  COVERAGE_TEMPLATE,
  PHARMACY_TEMPLATE,
  RECOMMENDATION_TEMPLATE,
  renderText,
  STATUS_TEMPLATE,
  type ExplanationText,
  type PatientExplanation,
} from '../features/patient-export/explanationModel';
import de from '../i18n/locales/de-CH.json';
import en from '../i18n/locales/en-CH.json';
import fr from '../i18n/locales/fr-CH.json';
import { BRAND_IN_ENGINE_TEXT, mixedResult, result, vaccine, type VaccineValues } from './patientExplanationFixture';

const LOCALES = { 'de-CH': de, 'fr-CH': fr, 'en-CH': en } as const;

function flatten(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'string') out[key] = v;
      else Object.assign(out, flatten(v, key));
    }
  }
  return out;
}

/** Every patient template string, per locale. */
const TEMPLATES = Object.fromEntries(
  Object.entries(LOCALES).map(([loc, json]) => [loc, flatten((json as Record<string, unknown>).patientInfo)]),
) as Record<keyof typeof LOCALES, Record<string, string>>;

/** Every text line of an explanation, rendered in one language (what the patient reads). */
function renderAll(e: PatientExplanation, locale: string): string {
  const t = i18n.getFixedT(locale);
  const say = (x: ExplanationText) => renderText(t, x, locale);
  const lines: string[] = [];
  for (const v of e.vaccines) {
    lines.push(say(v.status), ...v.requirements.map(say), say(v.coverage.today), say(v.coverage.from2027));
    lines.push(say(v.coverage.condition), ...v.nextSteps.map(say));
    if (v.recommendation) lines.push(say(v.recommendation));
    if (v.pharmacy) lines.push(say(v.pharmacy));
    if (v.nextDue) lines.push(say(v.nextDue));
  }
  lines.push(...e.closing.map(say));
  return lines.join('\n');
}

/** Product names that must never appear in our own patient wording (vaccines in the case and common combinations). */
const BRAND_NAMES = [
  'GSK',
  'Shingrix',
  'Zostavax',
  'Boostrix',
  'Revaxis',
  'Adacel',
  'Td-pur',
  'Infanrix',
  'Prevenar',
  'Vaxneuvance',
  'Pneumovax',
  'Apexxnar',
  'Menveo',
  'Nimenrix',
  'MenQuadfi',
  'Bexsero',
  'Arexvy',
  'Abrysvo',
  'mResvia',
  'Comirnaty',
  'Spikevax',
  'Nuvaxovid',
  'Encepur',
  'FSME-Immun',
  'Fluarix',
  'Vaxigrip',
  'Influvac',
  'Efluelda',
  'Fluad',
  'Engerix',
  'Twinrix',
  'Havrix',
  'Gardasil',
];

/** "Covered" must never read as free of charge, in any language. */
const FREE_OF_CHARGE = /\b(gratis|kostenlos|kostenfrei|umsonst|unentgeltlich|gratuit\w*|sans frais|free|at no cost|no charge)\b/i;

/** Benefit or risk claims the templates must not make. */
const BENEFIT_OR_RISK = /\b(schützt|Schutz|wirksam\w*|Nebenwirkung\w*|Risiko\w*|protect\w*|effective\w*|side effects?|risks?|protège\w*|efficac\w*|risques?|effets secondaires|safe|sicher)\b/i;

afterEach(async () => {
  await setLocale('de-CH');
});

describe('buildExplanation matches the result', () => {
  it('maps each engine status value to its own template, and unknown values to a neutral fallback', () => {
    for (const [value, key] of Object.entries(STATUS_TEMPLATE)) {
      const e = buildExplanation(result([vaccine('influenza', { status: value })]));
      expect(e.vaccines[0]?.status.key).toBe(key);
    }
    const unknown = buildExplanation(result([vaccine('influenza', { status: 'something_new' })]));
    expect(unknown.vaccines[0]?.status.key).toBe('patientInfo.status.unknown');
    const none = buildExplanation(result([vaccine('influenza', {})]));
    expect(none.vaccines[0]?.status.key).toBe('patientInfo.status.unknown');
  });

  it('maps recommendation, pharmacy and both coverage dates one value at a time', () => {
    const e = buildExplanation(mixedResult());
    const [zoster, dtp] = e.vaccines;
    expect(zoster?.recommendation?.key).toBe(RECOMMENDATION_TEMPLATE.recommended);
    expect(zoster?.pharmacy?.key).toBe(PHARMACY_TEMPLATE.allowed);
    expect(zoster?.coverage.today.key).toBe(COVERAGE_TEMPLATE.covered_pharmacy);
    expect(zoster?.coverage.from2027.key).toBe(COVERAGE_TEMPLATE.covered_with_medical_order);
    expect(dtp?.pharmacy?.key).toBe(PHARMACY_TEMPLATE.doctor_needed);
    expect(dtp?.coverage.today.key).toBe(COVERAGE_TEMPLATE.needs_info);
    const missing = buildExplanation(result([vaccine('influenza', { status: 'due_now' })]));
    expect(missing.vaccines[0]?.coverage.today.key).toBe('patientInfo.coverage.not_supplied');
    expect(missing.vaccines[0]?.recommendation).toBeNull();
    expect(missing.vaccines[0]?.pharmacy).toBeNull();
  });

  it('lists only evaluated vaccines, and the others as not assessed (never as up to date)', () => {
    const e = buildExplanation(mixedResult());
    expect(e.vaccines.map((v) => v.vaccineId)).toEqual(['herpes_zoster', 'dtp_booster']);
    expect(e.notEvaluated).toEqual(['rsv']);
  });

  it('flags open information from the result and marks incomplete results as partial', () => {
    const e = buildExplanation(mixedResult());
    expect(e.vaccines.map((v) => v.historyNeedsClarification)).toEqual([false, true]);
    expect(e.partial).toBe(false);
    expect(buildExplanation(mixedResult({ completeness: 'incomplete' })).partial).toBe(true);
    expect(buildExplanation(mixedResult({ follow_up: { field: 'pregnant', text: 'x' } })).partial).toBe(true);
  });

  it('derives doctor and medical-order lines from the pharmacy and coverage values only', () => {
    // Status says doctor_needed, but pharmacy and coverage do not: no requirement line.
    const statusOnly = buildExplanation(
      result([
        vaccine('influenza', {
          status: 'doctor_needed',
          recommendation: 'not_recommended',
          pharmacy: 'allowed',
          coverage_today: 'covered_pharmacy',
          coverage_2027: 'covered_pharmacy',
        }),
      ]),
    ).vaccines[0];
    expect(statusOnly?.doctorAssessmentNeeded).toBe(false);
    expect(statusOnly?.medicalOrderForReimbursement).toEqual({ today: false, from2027: false });
    expect(statusOnly?.requirements).toEqual([]);
    expect(statusOnly?.nextSteps.map((s) => s.key)).toEqual([]);

    const [zoster, dtp] = buildExplanation(mixedResult()).vaccines;
    expect(zoster?.medicalOrderForReimbursement).toEqual({ today: false, from2027: true });
    expect(zoster?.requirements).toEqual([
      { key: 'patientInfo.requirement.medicalOrder2027', dates: { date: '2027-01-01' } },
    ]);
    expect(dtp?.doctorAssessmentNeeded).toBe(true);
    expect(dtp?.requirements.map((r) => r.key)).toEqual(['patientInfo.requirement.doctor']);
  });

  it('gives each next step from one displayed value, without duplicates', () => {
    const [zoster, dtp] = buildExplanation(mixedResult()).vaccines;
    expect(zoster?.nextSteps.map((s) => s.key)).toEqual([
      'patientInfo.next.discussVaccination',
      'patientInfo.next.askMedicalOrder',
    ]);
    expect(dtp?.nextSteps.map((s) => s.key)).toEqual(['patientInfo.next.seeDoctor', 'patientInfo.next.bringRecords']);
    const both = buildExplanation(
      result([
        vaccine('influenza', {
          status: 'due_now',
          coverage_today: 'covered_with_medical_order',
          coverage_2027: 'covered_with_medical_order',
        }),
      ]),
    ).vaccines[0];
    expect(both?.nextSteps.filter((s) => s.key === 'patientInfo.next.askMedicalOrder')).toHaveLength(1);
  });

  it('takes the next date only from the engine and never computes one', () => {
    const at = (next_due: VaccineValues['next_due']) =>
      buildExplanation(result([vaccine('influenza', { status: 'due_now', next_due })])).vaccines[0]?.nextDue;
    expect(at({ date: '2027-03-01' })).toEqual({ key: 'patientInfo.nextDue.date', dates: { date: '2027-03-01' } });
    expect(at({ earliest: '2027-01-10', latest: '2027-02-10' })).toEqual({
      key: 'patientInfo.nextDue.window',
      dates: { from: '2027-01-10', to: '2027-02-10' },
    });
    expect(at({ earliest: '2027-01-10' })).toEqual({ key: 'patientInfo.nextDue.earliest', dates: { date: '2027-01-10' } });
    expect(at({})).toBeNull();
    expect(at({ date: '2027' })).toBeNull();
  });

  it('is pure: same input, same output, whatever the interface language, and the input is not changed', async () => {
    const r = mixedResult();
    const before = JSON.stringify(r);
    const first = buildExplanation(r);
    await setLocale('fr-CH');
    const second = buildExplanation(r);
    expect(second).toEqual(first);
    expect(JSON.stringify(r)).toBe(before);
  });
});

describe('patient templates', () => {
  it('have the same keys in all three languages, and every key the model can produce exists', () => {
    const keys = Object.keys(TEMPLATES['de-CH']).sort();
    expect(Object.keys(TEMPLATES['fr-CH']).sort()).toEqual(keys);
    expect(Object.keys(TEMPLATES['en-CH']).sort()).toEqual(keys);
    const produced = [
      ...Object.values(STATUS_TEMPLATE),
      ...Object.values(RECOMMENDATION_TEMPLATE),
      ...Object.values(PHARMACY_TEMPLATE),
      ...Object.values(COVERAGE_TEMPLATE),
      'patientInfo.status.unknown',
      'patientInfo.recommendation.unknown',
      'patientInfo.pharmacy.unknown',
      'patientInfo.coverage.unknown',
      'patientInfo.coverage.not_supplied',
      'patientInfo.coverageCondition',
    ];
    for (const key of produced) expect(keys).toContain(key.replace(/^patientInfo\./, ''));
  });

  it('contain no brand names in any language, and engine text with a brand name never reaches the patient text', () => {
    for (const [loc, strings] of Object.entries(TEMPLATES)) {
      for (const [key, text] of Object.entries(strings)) {
        for (const brand of BRAND_NAMES) {
          expect(text.toLowerCase().includes(brand.toLowerCase()), `${loc} ${key} contains ${brand}`).toBe(false);
        }
      }
    }
    const e = buildExplanation(mixedResult());
    for (const loc of SUPPORTED_LOCALES) expect(renderAll(e, loc)).not.toContain(BRAND_IN_ENGINE_TEXT);
  });

  it('never use "free of charge" wording; covered stays conditional and payment is not guaranteed', () => {
    for (const [loc, strings] of Object.entries(TEMPLATES)) {
      for (const [key, text] of Object.entries(strings)) {
        expect(FREE_OF_CHARGE.test(text), `${loc} ${key}: ${text}`).toBe(false);
      }
    }
    expect(TEMPLATES['de-CH'].coverageCondition).toMatch(/nicht garantiert.*Franchise.*Selbstbehalt/);
    expect(TEMPLATES['fr-CH'].coverageCondition).toMatch(/pas garantie.*franchise.*quote-part/);
    expect(TEMPLATES['en-CH'].coverageCondition).toMatch(/not guaranteed.*deductible.*co-payment/);
    for (const strings of Object.values(TEMPLATES)) {
      expect(strings['coverage.covered_pharmacy']).toMatch(/(Bedingungen|conditions)/);
      expect(strings['coverage.covered_with_medical_order']).toMatch(/(Bedingungen|conditions)/);
    }
    // Every vaccine carries the limitation note, whatever its coverage value.
    for (const v of buildExplanation(mixedResult()).vaccines) expect(v.coverage.condition.key).toBe('patientInfo.coverageCondition');
  });

  it('make no benefit or risk claims and add no recommendation the engine did not give', () => {
    for (const [loc, strings] of Object.entries(TEMPLATES)) {
      for (const [key, text] of Object.entries(strings)) {
        expect(BENEFIT_OR_RISK.test(text), `${loc} ${key}: ${text}`).toBe(false);
      }
    }
    for (const value of ['optional_on_request', 'not_recommended', 'due_later', 'needs_info']) {
      const e = buildExplanation(
        result([vaccine('influenza', { status: 'not_recommended', recommendation: value, pharmacy: 'allowed' })]),
      );
      for (const loc of SUPPORTED_LOCALES) {
        const recommended = i18n.getFixedT(loc)('patientInfo.recommendation.recommended');
        expect(renderAll(e, loc)).not.toContain(recommended);
        expect(e.vaccines[0]?.nextSteps.map((s) => s.key)).not.toContain('patientInfo.next.discussVaccination');
      }
    }
  });

  it('use Swiss spelling (no ß) and render dates in the patient language', () => {
    expect(Object.values(TEMPLATES['de-CH']).join(' ')).not.toContain('ß');
    const nextDue = { key: 'patientInfo.nextDue.date', dates: { date: '2027-03-01' } };
    expect(renderText(i18n.getFixedT('de-CH'), nextDue, 'de-CH')).toContain('1. März 2027');
    expect(renderText(i18n.getFixedT('fr-CH'), nextDue, 'fr-CH')).toContain('1 mars 2027');
    expect(renderText(i18n.getFixedT('en-CH'), nextDue, 'en-CH')).toContain('1 March 2027');
  });
});
