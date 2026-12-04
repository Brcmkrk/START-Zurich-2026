import type { VaccineId } from '../../types/api';
import {
  CORE_VACCINE_IDS,
  type AntigenId,
  type CatalogueId,
  type CoreVaccineId,
} from './model';

/**
 * The provisional frontend catalogue mapped to the FastAPI contract. Bookkeeping only: which code means which
 * category. There is deliberately no brand-name knowledge here: the booklet reader or the pharmacist supplies the
 * antigen components of a product. The only codes decoded are the contract's own (VaccineId and its dose codes).
 */

/** Frontend category -> contract VaccineId. */
export const CORE_TO_CONTRACT: Record<CoreVaccineId, VaccineId> = {
  influenza: 'influenza',
  covid19: 'covid19',
  tbe: 'tbe',
  herpes_zoster: 'herpes_zoster',
  dtap_booster: 'dtp_booster',
  pneumococcal: 'pneumococcal',
  // Note: a MenB or MenC record is not ACWY. The adapter checks the components before sending a dose.
  meningococcal: 'meningococcal_acwy',
  rsv: 'rsv',
};

/** Contract VaccineId -> frontend category. */
export const CONTRACT_TO_CORE: Record<VaccineId, CoreVaccineId> = Object.fromEntries(
  Object.entries(CORE_TO_CONTRACT).map(([core, contract]) => [contract, core]),
) as Record<VaccineId, CoreVaccineId>;

export function isCoreVaccineId(id: unknown): id is CoreVaccineId {
  return typeof id === 'string' && (CORE_VACCINE_IDS as readonly string[]).includes(id);
}

/**
 * Components that are true by definition of the category, used to prefill a new record. None for the
 * diphtheria-tetanus-pertussis and meningococcal categories: dT, dTpa, with or without polio, ACWY, B or C differ,
 * so the pharmacist picks them.
 */
export const DEFAULT_ANTIGENS: Partial<Record<CatalogueId, AntigenId[]>> = {
  influenza: ['influenza'],
  covid19: ['covid19'],
  tbe: ['tbe'],
  herpes_zoster: ['herpes_zoster'],
  pneumococcal: ['pneumococcal'],
  rsv: ['rsv'],
  mmr: ['measles', 'mumps', 'rubella'],
  hepatitis_a: ['hepatitis_a'],
  hepatitis_b: ['hepatitis_b'],
  hpv: ['hpv'],
  polio: ['polio'],
  hib: ['hib'],
};

/** The contract's dose codes ("VaccineId or a component such as dT, dTpa, dTpa-IPV, PCV13, PCV20, PPV23, MenC, zoster_live"). */
const CONTRACT_DOSE_CODES: Record<string, { vaccine_id: CatalogueId; antigen_components: AntigenId[] }> = {
  dT: { vaccine_id: 'dtap_booster', antigen_components: ['diphtheria', 'tetanus'] },
  dTpa: { vaccine_id: 'dtap_booster', antigen_components: ['diphtheria', 'tetanus', 'pertussis'] },
  'dTpa-IPV': { vaccine_id: 'dtap_booster', antigen_components: ['diphtheria', 'tetanus', 'pertussis', 'polio'] },
  PCV13: { vaccine_id: 'pneumococcal', antigen_components: ['pneumococcal'] },
  PCV20: { vaccine_id: 'pneumococcal', antigen_components: ['pneumococcal'] },
  PPV23: { vaccine_id: 'pneumococcal', antigen_components: ['pneumococcal'] },
  MenC: { vaccine_id: 'meningococcal', antigen_components: ['meningococcal_c'] },
  zoster_live: { vaccine_id: 'herpes_zoster', antigen_components: ['herpes_zoster'] },
};

/** Contract VaccineId -> components that the id itself states (none for dtp_booster: the id does not say which). */
const CONTRACT_ID_COMPONENTS: Record<VaccineId, AntigenId[]> = {
  influenza: ['influenza'],
  covid19: ['covid19'],
  tbe: ['tbe'],
  herpes_zoster: ['herpes_zoster'],
  dtp_booster: [],
  pneumococcal: ['pneumococcal'],
  meningococcal_acwy: ['meningococcal_acwy'],
  rsv: ['rsv'],
};

/**
 * Decodes a vaccine code from the booklet reader (contract VaccineId or dose code). Dose codes are case-sensitive
 * on purpose (dT is not DT). Anything else is not identified: { vaccine_id: null, antigen_components: [] }.
 */
export function contractToCatalogue(code: string | null | undefined): {
  vaccine_id: CatalogueId | null;
  antigen_components: AntigenId[];
} {
  if (!code) return { vaccine_id: null, antigen_components: [] };
  const trimmed = code.trim();
  const dose = CONTRACT_DOSE_CODES[trimmed];
  if (dose) return { vaccine_id: dose.vaccine_id, antigen_components: [...dose.antigen_components] };
  const id = trimmed.toLowerCase() as VaccineId;
  if (Object.prototype.hasOwnProperty.call(CONTRACT_TO_CORE, id)) {
    return { vaccine_id: CONTRACT_TO_CORE[id], antigen_components: [...CONTRACT_ID_COMPONENTS[id]] };
  }
  return { vaccine_id: null, antigen_components: [] };
}

/**
 * The contract `Dose.vaccine` for a record, or null when the contract has no code for it. Meningococcal records
 * are sent only when their components say ACWY (as meningococcal_acwy) or C alone (as MenC); a MenB record or one
 * without components is not sent.
 */
export function contractDoseVaccine(
  vaccineId: CatalogueId | null,
  components: readonly AntigenId[],
): { code: string } | { code: null; reason: 'not_identified' | 'not_assessable_category' } {
  if (vaccineId === null) return { code: null, reason: 'not_identified' };
  if (!isCoreVaccineId(vaccineId)) return { code: null, reason: 'not_assessable_category' };
  if (vaccineId === 'meningococcal') {
    if (components.includes('meningococcal_acwy')) return { code: 'meningococcal_acwy' };
    if (components.includes('meningococcal_c') && !components.includes('meningococcal_b')) return { code: 'MenC' };
    if (components.length === 0) return { code: null, reason: 'not_identified' };
    return { code: null, reason: 'not_assessable_category' };
  }
  return { code: CORE_TO_CONTRACT[vaccineId] };
}
