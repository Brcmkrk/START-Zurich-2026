import { describe, expect, it } from 'vitest';
import de from '../i18n/locales/de-CH.json';
import en from '../i18n/locales/en-CH.json';
import fr from '../i18n/locales/fr-CH.json';
import { PHARMACY_PRESENTATION, presentationFor } from '../lib/api/adapters';
import { LABELS } from '../features/counter/patientLink.js';

// A severe acute illness: the engine answers the pharmacy question with 'due_later' (rule contra.acute_illness).
// Every screen that shows the pharmacy value names it in words, never as the raw value or a missing key.
describe('pharmacy value due_later', () => {
  it('the form results label it and do not mark it as confirmed', () => {
    const p = presentationFor(PHARMACY_PRESENTATION, 'pharmacy', 'due_later');
    expect(p.labelKey).toBe('presentation.pharmacy.due_later');
    expect(p.tone).not.toBe('confirmed');
  });

  it('every locale has the label and the patient text', () => {
    for (const loc of [de, fr, en] as any[]) {
      expect(loc.presentation.pharmacy.due_later).toBeTruthy();
      expect(loc.patientInfo.pharmacy.due_later).toBeTruthy();
    }
  });

  it('the counter patient sheet labels it in each language', () => {
    for (const lang of ['de', 'fr', 'en'] as const) {
      expect((LABELS as any)[lang].pha.due_later).toBeTruthy();
    }
  });
});
