import { afterEach, describe, expect, it, vi } from 'vitest';
import deCH from '../i18n/locales/de-CH.json';
import frCH from '../i18n/locales/fr-CH.json';
import enCH from '../i18n/locales/en-CH.json';
import { VIEWS } from '../app/views';
import i18n, { DEFAULT_LOCALE, LOCALE_TO_API, SUPPORTED_LOCALES, setLocale } from '../i18n';

type Tree = { [key: string]: string | Tree };

/** Every leaf as "a.b.c" -> value. */
function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

const locales = { 'de-CH': deCH as Tree, 'fr-CH': frCH as Tree, 'en-CH': enCH as Tree };
const flat = Object.fromEntries(Object.entries(locales).map(([k, v]) => [k, flatten(v)])) as Record<
  keyof typeof locales,
  Map<string, string>
>;

describe('locale files', () => {
  it('label every view in the main navigation', () => {
    for (const map of Object.values(flat)) for (const v of VIEWS) expect(map.get(`nav.${v}`)).toBeTruthy();
  });

  it('give every view one distinct tab name that no button repeats', async () => {
    // JR 2026-12-05: tab names "clear and unambiguous". A tab names a place; an action that reused a tab's words
    // ("Neue Beurteilung" was a tab, the form's heading and a delete button) made one string mean three things.
    await import('../features/counter/strings');
    const buttons = ['newCase', 'read', 'bookletChoose', 'bookletNone', 'checkStrike'];
    for (const locale of SUPPORTED_LOCALES) {
      const map = flat[locale];
      const tabs = VIEWS.map((v) => map.get(`nav.${v}`)!.toLowerCase());
      expect(new Set(tabs).size, locale).toBe(VIEWS.length);
      const actions = [
        map.get('assessment.clear')!,
        map.get('results.actions.new')!,
        map.get('review.submit')!,
        ...buttons.map((k) => i18n.getFixedT(locale, 'counter')(k)),
      ].map((a) => a.toLowerCase());
      for (const tab of tabs) for (const a of actions) expect(a.includes(tab) || tab.includes(a), `${locale}: ${tab} / ${a}`).toBe(false);
      // buttons that sit on one screen have distinct names, so a screen reader and a test can tell them apart
      expect(new Set(actions).size, `${locale}: ${actions.join(' | ')}`).toBe(actions.length);
      // the counter's own bundle no longer carries a second navigation label
      expect(i18n.getResourceBundle(locale, 'counter')).not.toHaveProperty('formView');
    }
  });

  it('have identical key sets in de-CH, fr-CH and en-CH', () => {
    const de = [...flat['de-CH'].keys()].sort();
    expect([...flat['fr-CH'].keys()].sort()).toEqual(de);
    expect([...flat['en-CH'].keys()].sort()).toEqual(de);
  });

  it('have no empty strings', () => {
    for (const [locale, map] of Object.entries(flat)) {
      const empty = [...map].filter(([, v]) => v.trim() === '').map(([k]) => `${locale}:${k}`);
      expect(empty).toEqual([]);
    }
  });

  it('use the same interpolation variables in every language', () => {
    const vars = (s: string) => [...s.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]).sort();
    for (const [key, de] of flat['de-CH']) {
      expect(vars(flat['fr-CH'].get(key) ?? ''), `fr-CH:${key}`).toEqual(vars(de));
      expect(vars(flat['en-CH'].get(key) ?? ''), `en-CH:${key}`).toEqual(vars(de));
    }
  });

  it('use Swiss German spelling (no ß)', () => {
    const withEszett = [...flat['de-CH']].filter(([, v]) => v.includes('ß')).map(([k]) => k);
    expect(withEszett).toEqual([]);
  });

  it('use the required insurance terms', () => {
    const all = (locale: keyof typeof flat) => [...flat[locale].values()].join('\n');
    expect(all('de-CH')).toContain('Grundversicherung (OKP)');
    expect(all('fr-CH')).toContain('Assurance obligatoire des soins (AOS)');
    expect(all('en-CH')).toContain('Compulsory health insurance');
  });

  it('do not claim clinically validated translations', () => {
    // The About page says the opposite; no string may claim validation.
    for (const [locale, map] of Object.entries(flat)) {
      for (const [key, value] of map) {
        expect(
          /clinically validated|klinisch validiert|validées sur le plan clinique/i.test(value) &&
            !/not|nicht|n’ont pas|n'ont pas/i.test(value),
          `${locale}:${key}`,
        ).toBe(false);
      }
    }
  });
});

describe('i18n runtime', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await setLocale('de-CH');
  });

  it('supports exactly de-CH (default), fr-CH and en-CH', () => {
    expect([...SUPPORTED_LOCALES]).toEqual(['de-CH', 'fr-CH', 'en-CH']);
    expect(DEFAULT_LOCALE).toBe('de-CH');
    const fallback = i18n.options.fallbackLng;
    expect(Array.isArray(fallback) ? fallback : [fallback]).toContain('de-CH');
    expect(LOCALE_TO_API).toEqual({ 'de-CH': 'de', 'fr-CH': 'fr', 'en-CH': 'en' });
  });

  it('starts in German when nothing is stored', () => {
    // setup.ts imports the i18n module with an empty jsdom localStorage.
    expect(i18n.language).toBe('de-CH');
  });

  it('switches language, updates <html lang> and stores only the language preference', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await setLocale('fr-CH');
    expect(i18n.language).toBe('fr-CH');
    expect(document.documentElement.lang).toBe('fr-CH');
    expect(i18n.t('nav.sources')).toBe('Sources de référence');
    expect(setItem.mock.calls.map(([key]) => key)).toEqual(['vaxguide.language']);
    expect(setItem).toHaveBeenCalledWith('vaxguide.language', 'fr-CH');

    await setLocale('en-CH');
    expect(document.documentElement.lang).toBe('en-CH');
    expect(i18n.t('results.coverageToday')).toBe('Compulsory health insurance today');
  });

  it('uses plural forms', async () => {
    expect(i18n.t('assessment.errorSummary', { count: 1 })).toBe('Bitte prüfen Sie 1 markierte Angabe.');
    expect(i18n.t('assessment.errorSummary', { count: 3 })).toBe('Bitte prüfen Sie 3 markierte Angaben.');
    await setLocale('fr-CH');
    expect(i18n.t('sources.count', { count: 2 })).toBe('2 sources');
  });
});
