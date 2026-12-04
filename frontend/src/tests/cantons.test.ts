import { describe, expect, it } from 'vitest';
import { CANTONS, cantonName, isCantonCode, searchCantons } from '../lib/cantons';
import { CANTON_CODES } from '../lib/config';

describe('cantons', () => {
  it('lists all 26 cantons with a name in every language', () => {
    expect(CANTONS.map((c) => c.code)).toEqual([...CANTON_CODES]);
    for (const c of CANTONS) {
      expect(c.name.de.length).toBeGreaterThan(0);
      expect(c.name.fr.length).toBeGreaterThan(0);
      expect(c.name.en.length).toBeGreaterThan(0);
    }
  });

  it('shows the localized name and keeps the code', () => {
    expect(cantonName('GE', 'de-CH')).toBe('Genf');
    expect(cantonName('GE', 'fr-CH')).toBe('Genève');
    expect(cantonName('VS', 'de-CH')).toBe('Wallis');
    expect(cantonName('VS', 'fr-CH')).toBe('Valais');
    expect(isCantonCode('ZH')).toBe(true);
    expect(isCantonCode('XX')).toBe(false);
  });

  it('finds a canton by its code, first', () => {
    expect(searchCantons('ge', 'de-CH')[0]).toBe('GE');
    expect(searchCantons('ZH', 'fr-CH')[0]).toBe('ZH');
  });

  it('finds a canton by any language name, ignoring case and accents', () => {
    expect(searchCantons('Genève', 'de-CH')).toContain('GE');
    expect(searchCantons('geneve', 'en-CH')).toContain('GE');
    expect(searchCantons('genf', 'fr-CH')).toContain('GE');
    expect(searchCantons('graubunden', 'fr-CH')).toContain('GR');
    expect(searchCantons('grisons', 'de-CH')).toContain('GR');
    expect(searchCantons('wallis', 'fr-CH')).toEqual(['VS']);
  });

  it('returns all 26 sorted by the localized name for an empty query', () => {
    const de = searchCantons('', 'de-CH');
    expect(de).toHaveLength(26);
    const names = de.map((c) => cantonName(c, 'de-CH'));
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'de-CH', { sensitivity: 'base' })));
  });

  it('returns nothing for a query that matches no canton', () => {
    expect(searchCantons('xyz', 'de-CH')).toEqual([]);
  });
});
