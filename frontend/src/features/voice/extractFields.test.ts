import { extractFields, hasFields } from './extractFields';

describe('extractFields (voice, local)', () => {
  it('reads canton, age and vaccines from a German sentence', () => {
    const r = extractFields('Frau, 70 Jahre alt, aus Zürich, möchte die Grippeimpfung und Gürtelrose');
    expect(r.values).toEqual({ canton: 'ZH', ageYears: '70', vaccines: ['influenza', 'herpes_zoster'] });
    expect(r.immunodeficiencyMentioned).toBe(false);
  });

  it('reads French and English sentences', () => {
    expect(extractFields('72 ans, Vaud, vaccin contre la grippe').values).toEqual({
      canton: 'VD',
      ageYears: '72',
      vaccines: ['influenza'],
    });
    expect(extractFields('65-year-old from Geneva, flu and RSV').values).toEqual({
      canton: 'GE',
      ageYears: '65',
      vaccines: ['influenza', 'rsv'],
    });
  });

  it('matches canton codes only as upper-case tokens', () => {
    expect(extractFields('BE, 50 Jahre').values.canton).toBe('BE');
    expect(extractFields('so be it, 50 years').values.canton).toBeUndefined();
    expect(extractFields('Basel-Stadt').values.canton).toBe('BS');
  });

  it('does not take a time span for the age', () => {
    expect(extractFields('letzte Impfung vor 2 Jahren').values.ageYears).toBeUndefined();
    expect(extractFields('last dose 2 years ago').values.ageYears).toBeUndefined();
    expect(extractFields('dernière dose il y a 3 ans').values.ageYears).toBeUndefined();
    expect(extractFields('Alter 130').values.ageYears).toBeUndefined();
  });

  it('reads a date of birth written day first', () => {
    expect(extractFields('geboren am 12.3.1955').values.birthDate).toBe('1955-03-12');
    expect(extractFields('born 31.02.1955').values.birthDate).toBeUndefined();
  });

  it('handles negated pregnancy', () => {
    expect(extractFields('sie ist schwanger').values.pregnant).toBe('yes');
    expect(extractFields('nicht schwanger').values.pregnant).toBe('no');
    expect(extractFields("elle n'est pas enceinte").values.pregnant).toBe('no');
    expect(extractFields('not pregnant').values.pregnant).toBe('no');
  });

  it('never guesses the degree of an immunodeficiency', () => {
    const mention = extractFields('hat eine Immunschwäche');
    expect(mention.values.immunodeficiency).toBeUndefined();
    expect(mention.immunodeficiencyMentioned).toBe(true);
    expect(extractFields('schwere Immunschwäche').values.immunodeficiency).toBe('severe');
    expect(extractFields('keine Immunschwäche').values.immunodeficiency).toBe('none');
    expect(extractFields('immunodéficience modérée').values.immunodeficiency).toBe('moderate');
  });

  it('recognises nothing in an unrelated sentence', () => {
    const r = extractFields('Guten Tag');
    expect(hasFields(r)).toBe(false);
    expect(r.immunodeficiencyMentioned).toBe(false);
  });
});
