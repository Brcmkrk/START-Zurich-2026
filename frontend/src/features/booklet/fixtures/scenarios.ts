import type { AntigenId, BookletNote, CatalogueId, VerificationStatus } from '../../assessment/model';
import type { ApiLang } from '../../../types/api';

/**
 * SYNTHETIC demonstration fixtures for booklet scenarios A-G. They are NOT taken from the GSK training booklets
 * (we do not have those images): they are invented, structured stand-ins for what a booklet reader could return,
 * built only to test how the interface handles each situation. They contain no assessment and no recommendation.
 * Brand names appear only as text written in a booklet. Antigen components are stated here as reader output; no
 * code derives them from a brand. Used only through createDemoBookletReader, after an explicit pharmacist action,
 * and always shown as demonstration data.
 */

export type DemoScenarioId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';

export interface FixtureRecord {
  vaccine_id: CatalogueId | null;
  original_vaccine_name: string | null;
  antigen_components: AntigenId[];
  /** The date exactly as written; parsed with its precision, never padded. null = no date written. */
  date_text: string | null;
  dose_annotation?: string;
  source_page: number;
  section_heading?: string;
  unclear?: boolean;
  /** The reader's reason, in the language the booklet was read in (a real reader answers in the request language). */
  unclear_reason?: Record<ApiLang, string>;
  note?: string;
  lot?: string;
  /** Expiry printed on the sticker: never the administration date. */
  expiry_text?: string;
  status?: VerificationStatus;
}

export interface DemoScenario {
  id: DemoScenarioId;
  /** i18n key of the scenario title. */
  title_key: string;
  pages: number;
  records: FixtureRecord[];
  notes: Pick<BookletNote, 'text' | 'source_page' | 'kind'>[];
  /** Birth date as written on the booklet cover, or null. */
  birth_date_text: string | null;
  /** [page, identical earlier page]: simulates the same page uploaded twice. */
  duplicate_pages?: [number, number][];
}

const REASON_HANDWRITTEN: Record<ApiLang, string> = {
  de: 'Handschriftlicher Eintrag',
  fr: 'Inscription manuscrite',
  en: 'Handwritten entry',
};
const REASON_HEADING: Record<ApiLang, string> = {
  de: 'Eintrag passt nicht zur Seitenüberschrift',
  fr: 'L’inscription ne correspond pas au titre de la page',
  en: 'Entry does not match the page heading',
};

const DTP_HEADING = 'Diphtherie / Tetanus / Pertussis';

export const SCENARIOS: Record<DemoScenarioId, DemoScenario> = {
  // A: historical combination vaccines; every entry keeps its own wording and components.
  A: {
    id: 'A',
    title_key: 'demoScenario.A',
    pages: 1,
    birth_date_text: '02.02.1971',
    notes: [],
    records: [
      {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'DiTePer + Polio',
        antigen_components: ['diphtheria', 'tetanus', 'pertussis', 'polio'],
        date_text: '14.03.1972',
        source_page: 1,
        section_heading: DTP_HEADING,
        unclear: true,
        unclear_reason: REASON_HANDWRITTEN,
      },
      {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'DiTePer + Polio',
        antigen_components: ['diphtheria', 'tetanus', 'pertussis', 'polio'],
        date_text: '20.09.1972',
        source_page: 1,
        section_heading: DTP_HEADING,
        unclear: true,
        unclear_reason: REASON_HANDWRITTEN,
      },
      {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'dT',
        antigen_components: ['diphtheria', 'tetanus'],
        date_text: '03.05.1988',
        source_page: 1,
        section_heading: DTP_HEADING,
        unclear: true,
        unclear_reason: REASON_HANDWRITTEN,
      },
      {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'Boostrix',
        antigen_components: ['diphtheria', 'tetanus', 'pertussis'],
        date_text: '11.11.2009',
        source_page: 1,
        section_heading: DTP_HEADING,
        lot: 'SYN-0001',
        expiry_text: '06.2011',
      },
    ],
  },
  // B: year-only tetanus date and one documented zoster dose (no second dose is invented).
  B: {
    id: 'B',
    title_key: 'demoScenario.B',
    pages: 1,
    birth_date_text: null,
    notes: [],
    records: [
      {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'Tetanus',
        antigen_components: ['tetanus'],
        date_text: '1977',
        source_page: 1,
        section_heading: 'Tetanus',
      },
      {
        vaccine_id: 'herpes_zoster',
        original_vaccine_name: 'Herpes zoster',
        antigen_components: ['herpes_zoster'],
        date_text: '15.10.2026',
        dose_annotation: '1. Dosis',
        source_page: 1,
        section_heading: 'Andere Impfungen',
      },
    ],
  },
  // C: an uncertain allergy note, kept verbatim; never a confirmed allergy and never "no allergies".
  C: {
    id: 'C',
    title_key: 'demoScenario.C',
    pages: 1,
    birth_date_text: null,
    notes: [{ text: 'Penicillin?', source_page: 1, kind: 'allergy' }],
    records: [
      {
        vaccine_id: 'influenza',
        original_vaccine_name: 'Grippe',
        antigen_components: ['influenza'],
        date_text: '15.10.2024',
        source_page: 1,
        section_heading: 'Grippe',
      },
      {
        vaccine_id: 'influenza',
        original_vaccine_name: 'Grippe',
        antigen_components: ['influenza'],
        date_text: '20.10.2025',
        source_page: 1,
        section_heading: 'Grippe',
      },
      {
        vaccine_id: 'tbe',
        original_vaccine_name: 'FSME',
        antigen_components: ['tbe'],
        date_text: '10.04.2019',
        source_page: 1,
        section_heading: 'FSME',
      },
    ],
  },
  // D: two documented TBE doses and nothing else; documented doses are not a complete history.
  D: {
    id: 'D',
    title_key: 'demoScenario.D',
    pages: 1,
    birth_date_text: null,
    notes: [],
    records: [
      {
        vaccine_id: 'tbe',
        original_vaccine_name: 'Encepur',
        antigen_components: ['tbe'],
        date_text: '02.04.2020',
        source_page: 1,
        section_heading: 'FSME',
      },
      {
        vaccine_id: 'tbe',
        original_vaccine_name: 'Encepur',
        antigen_components: ['tbe'],
        date_text: '04.05.2020',
        source_page: 1,
        section_heading: 'FSME',
      },
    ],
  },
  // E: combination vaccines, French booklet text and a dose annotation "1/2" kept for review.
  E: {
    id: 'E',
    title_key: 'demoScenario.E',
    pages: 2,
    birth_date_text: null,
    notes: [{ text: 'Carnet recopié depuis l’ancien carnet', source_page: 1, kind: 'other' }],
    records: [
      {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'Infanrix hexa',
        antigen_components: ['diphtheria', 'tetanus', 'pertussis', 'polio', 'hib', 'hepatitis_b'],
        date_text: '15.03.2011',
        source_page: 1,
        section_heading: 'Diphtérie / Tétanos / Coqueluche',
      },
      {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'Boostrix',
        antigen_components: ['diphtheria', 'tetanus', 'pertussis'],
        date_text: '12.09.2023',
        source_page: 1,
        section_heading: 'Diphtérie / Tétanos / Coqueluche',
      },
      {
        vaccine_id: 'mmr',
        original_vaccine_name: 'Priorix',
        antigen_components: ['measles', 'mumps', 'rubella'],
        date_text: '20.06.2012',
        source_page: 1,
        section_heading: 'Rougeole / Oreillons / Rubéole',
      },
      {
        vaccine_id: 'hpv',
        original_vaccine_name: 'Gardasil 9',
        antigen_components: ['hpv'],
        date_text: '05.10.2024',
        dose_annotation: '1/2',
        source_page: 2,
        section_heading: 'Autres vaccinations',
        note: 'vaccin reçu en pharmacie',
      },
      {
        vaccine_id: 'meningococcal',
        original_vaccine_name: 'Bexsero',
        antigen_components: ['meningococcal_b'],
        date_text: '18.01.2025',
        source_page: 2,
        section_heading: 'Autres vaccinations',
      },
    ],
  },
  // F: a COVID-19 entry on a page headed "Influenza": the entry's own identity is kept, review requested.
  F: {
    id: 'F',
    title_key: 'demoScenario.F',
    pages: 1,
    birth_date_text: null,
    notes: [],
    records: [
      {
        vaccine_id: 'influenza',
        original_vaccine_name: 'Grippe',
        antigen_components: ['influenza'],
        date_text: '18.10.2023',
        source_page: 1,
        section_heading: 'Influenza',
      },
      {
        vaccine_id: 'covid19',
        original_vaccine_name: 'COVID-19',
        antigen_components: ['covid19'],
        date_text: '02.11.2023',
        source_page: 1,
        section_heading: 'Influenza',
        unclear: true,
        unclear_reason: REASON_HEADING,
      },
    ],
  },
  // G: the same page uploaded twice; page 2 repeats page 1. Two flu entries on page 1 are real repeats.
  G: {
    id: 'G',
    title_key: 'demoScenario.G',
    pages: 2,
    birth_date_text: null,
    notes: [],
    duplicate_pages: [[2, 1]],
    records: [1, 2].flatMap((page) => [
      {
        vaccine_id: 'influenza' as const,
        original_vaccine_name: 'Grippe',
        antigen_components: ['influenza' as const],
        date_text: '12.10.2022',
        source_page: page,
        section_heading: 'Grippe',
      },
      {
        vaccine_id: 'influenza' as const,
        original_vaccine_name: 'Grippe',
        antigen_components: ['influenza' as const],
        date_text: '15.10.2023',
        source_page: page,
        section_heading: 'Grippe',
      },
      {
        vaccine_id: 'tbe' as const,
        original_vaccine_name: 'FSME',
        antigen_components: ['tbe' as const],
        date_text: '03.03.2021',
        source_page: page,
        section_heading: 'FSME',
      },
    ]),
  },
};
