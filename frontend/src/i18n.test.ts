import { describe, expect, it } from 'vitest';
import { UI_TEXT } from './i18n';

describe('i18n dictionaries', () => {
  it('have identical keys across de, fr, en, it', () => {
    const deKeys = Object.keys(UI_TEXT.de).sort();
    expect(Object.keys(UI_TEXT.fr).sort()).toEqual(deKeys);
    expect(Object.keys(UI_TEXT.en).sort()).toEqual(deKeys);
    expect(Object.keys(UI_TEXT.it).sort()).toEqual(deKeys);
  });
});
