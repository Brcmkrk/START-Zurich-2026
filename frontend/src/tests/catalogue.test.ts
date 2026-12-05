import { describe, expect, it } from 'vitest';
import {
  CONTRACT_TO_CORE,
  CORE_TO_CONTRACT,
  DEFAULT_ANTIGENS,
  contractDoseVaccine,
  contractToCatalogue,
  isCoreVaccineId,
} from '../features/assessment/catalogue';
import { CORE_VACCINE_IDS } from '../features/assessment/model';
import { VACCINE_IDS } from '../types/api';

describe('catalogue', () => {
  it('maps every core category to a contract VaccineId and back', () => {
    expect(Object.keys(CORE_TO_CONTRACT).sort()).toEqual([...CORE_VACCINE_IDS].sort());
    expect(Object.values(CORE_TO_CONTRACT).sort()).toEqual([...VACCINE_IDS].sort());
    expect(CORE_TO_CONTRACT.dtap_booster).toBe('dtp_booster');
    expect(CORE_TO_CONTRACT.meningococcal).toBe('meningococcal_acwy');
    expect(CONTRACT_TO_CORE.dtp_booster).toBe('dtap_booster');
  });

  it('knows which ids are assessable', () => {
    expect(isCoreVaccineId('influenza')).toBe(true);
    expect(isCoreVaccineId('mmr')).toBe(false);
    expect(isCoreVaccineId('other')).toBe(false);
  });

  it('decodes contract ids and the contract dose codes', () => {
    expect(contractToCatalogue('tbe')).toEqual({ vaccine_id: 'tbe', antigen_components: ['tbe'] });
    expect(contractToCatalogue('dtp_booster')).toEqual({ vaccine_id: 'dtap_booster', antigen_components: [] });
    expect(contractToCatalogue('dT')).toEqual({ vaccine_id: 'dtap_booster', antigen_components: ['diphtheria', 'tetanus'] });
    expect(contractToCatalogue('dTpa-IPV').antigen_components).toEqual(['diphtheria', 'tetanus', 'pertussis', 'polio']);
    expect(contractToCatalogue('PCV20')).toEqual({ vaccine_id: 'pneumococcal', antigen_components: ['pneumococcal'] });
    expect(contractToCatalogue('MenC')).toEqual({ vaccine_id: 'meningococcal', antigen_components: ['meningococcal_c'] });
  });

  it('does not guess: unknown text, brands and wrong-case dose codes are not identified', () => {
    for (const code of ['Boostrix', 'DT', 'DiTePer', '', null, undefined]) {
      expect(contractToCatalogue(code)).toEqual({ vaccine_id: null, antigen_components: [] });
    }
  });

  it('prefills components only where the category defines them', () => {
    expect(DEFAULT_ANTIGENS.mmr).toEqual(['measles', 'mumps', 'rubella']);
    expect(DEFAULT_ANTIGENS.dtap_booster).toBeUndefined();
    expect(DEFAULT_ANTIGENS.meningococcal).toBeUndefined();
  });

  it('never sends a MenB record as meningococcal ACWY', () => {
    expect(contractDoseVaccine('meningococcal', ['meningococcal_b'])).toEqual({ code: null, reason: 'not_assessable_category' });
    expect(contractDoseVaccine('meningococcal', [])).toEqual({ code: null, reason: 'not_identified' });
    expect(contractDoseVaccine('meningococcal', ['meningococcal_acwy'])).toEqual({ code: 'meningococcal_acwy' });
    expect(contractDoseVaccine('meningococcal', ['meningococcal_c'])).toEqual({ code: 'MenC' });
    expect(contractDoseVaccine('dtap_booster', ['diphtheria', 'tetanus'])).toEqual({ code: 'dtp_booster' });
    expect(contractDoseVaccine('hpv', ['hpv'])).toEqual({ code: null, reason: 'not_assessable_category' });
    expect(contractDoseVaccine(null, [])).toEqual({ code: null, reason: 'not_identified' });
  });
});
