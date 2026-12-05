import { describe, expect, it } from 'vitest';
import type { VaccineDecision } from '../../types/api';
import { statusTone } from './model';
import { headTone, statusChip } from './statusChip';

const HIDDEN = new Set(['info_missing', 'on_request', 'not_recommended']);
const verdict = { value: 'allowed', rule_id: 'r', reason: '', citations: [] };

function vd(over: Partial<VaccineDecision>): VaccineDecision {
  return {
    vaccine: 'influenza',
    status: 'due_now',
    recommended: { ...verdict, value: 'recommended' },
    pharmacy: verdict,
    coverage: {},
    calculation: [],
    ...over,
  } as VaccineDecision;
}
const chip = (v: VaccineDecision) => statusChip(v, statusTone(v.status), HIDDEN);

describe('status chip', () => {
  it('a due dose OKP pays only on a doctor order is amber and names the order', () => {
    const c = chip(
      vd({
        status_note: 'order_pregnancy',
        status_text: 'Jetzt fällig, ärztliche Anordnung nötig für die OKP (Schwangerschaft)',
      }),
    );
    expect(c).toEqual({ tone: 'cond', text: 'Jetzt fällig, ärztliche Anordnung nötig für die OKP (Schwangerschaft)' });
  });

  it('a plain due dose stays green with the counter word', () => {
    expect(chip(vd({ status_note: null, status_text: 'Jetzt fällig' }))).toEqual({ tone: 'yes', text: null });
  });

  it('a catch-up shows since when it is due', () => {
    const c = chip(vd({ status: 'catch_up', next_due: '2026-11-15', status_text: 'Nachholen, fällig seit 15.11.2026' }));
    expect(c?.text).toBe('Nachholen, fällig seit 15.11.2026');
    expect(chip(vd({ status: 'catch_up', next_due: '2026-12-05', status_text: 'Nachholen' }))?.text).toBeNull();
    expect(chip(vd({ status: 'booster_due', status_text: 'Auffrischung fällig seit 14.04.2024' }))?.text).toBe(
      'Auffrischung fällig seit 14.04.2024',
    );
  });

  it('a severe acute illness reads as later, also while a fact is open', () => {
    const c = chip(
      vd({ status: 'info_missing', status_note: 'contra_acute', status_text: 'Angabe fehlt, schwere akute Erkrankung' }),
    );
    expect(c?.tone).toBe('later');
  });

  it('an open status without a clause shows no chip; an older engine without status_text uses the own word', () => {
    expect(chip(vd({ status: 'info_missing' }))).toBeNull();
    expect(chip(vd({ status: 'booster_due', next_due: '2024-04-14' }))).toEqual({ tone: 'yes', text: null });
  });

  it('a contraindication stays a doctor case', () => {
    const c = chip(vd({ status: 'doctor_needed', status_note: 'contra_anaphylaxis', status_text: 'Über den Arzt' }));
    expect(c?.tone).toBe('stop');
  });
});

describe('headTone: the vaccine navigation and the chip agree', () => {
  const hidden = new Set(['info_missing', 'on_request', 'not_recommended']);
  const v = (status: string, status_note: string | null) =>
    ({ vaccine: 'influenza', status, status_note, status_text: 'x' }) as unknown as VaccineDecision;
  it('a due dose that needs a doctor order for OKP is amber, not green', () => {
    expect(headTone(v('due_now', 'order_pregnancy'), hidden)).toBe('cond');
    expect(headTone(v('due_now', 'order_unknown_status'), hidden)).toBe('cond');
  });
  it('a severe acute illness reads as later', () => {
    expect(headTone(v('due_later', 'contra_acute'), hidden)).toBe('later');
  });
  it('without a clause the status keeps its own tone, also where the chip is hidden', () => {
    expect(headTone(v('due_now', null), hidden)).toBe(statusTone('due_now'));
    expect(headTone(v('info_missing', null), hidden)).toBe(statusTone('info_missing'));
  });
});
