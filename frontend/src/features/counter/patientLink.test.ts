import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decode, encode, ics, LABELS, longDate, tone } from './patientLink.js';
import { unbrand } from './PatientSheet';

const items = [
  { vaccine: 'influenza', recommended: 'recommended', pharmacy: 'allowed', coverage: 'covered_pharmacy', next: null },
  {
    vaccine: 'dtp_booster',
    recommended: 'due_later',
    pharmacy: 'needs_info',
    coverage: 'covered_with_medical_order',
    next: '2027-01-02',
  },
];

describe('patient link', () => {
  it('round-trips vaccines, verdicts and the next date', () => {
    expect(decode(`#${encode(items)}`)).toEqual(items);
  });

  it('puts nothing else in the fragment: no age, canton, condition or free text', () => {
    const withPersonal = items.map((x) => ({ ...x, age: 67, canton: 'ZH', conditions: ['diabetes'], reason: 'ab 65' }));
    const frag = encode(withPersonal);
    expect(frag).toBe('flu.RAP~dtp.LQM.20270102');
    expect(frag).toMatch(/^[a-z]+\.[A-Z]{3}(\.\d{8})?(~[a-z]+\.[A-Z]{3}(\.\d{8})?)*$/);
  });

  it('codes an unknown verdict as open, even one named like a built-in property', () => {
    const odd = [{ vaccine: 'influenza', recommended: 'toString', pharmacy: 'constructor', coverage: '__proto__', next: null }];
    expect(encode(odd)).toBe('flu.QQQ');
    expect(encode([{ ...odd[0]!, vaccine: 'hasOwnProperty' }])).toBe('');
    expect(decode('#constructor.RAP')).toEqual([]);
  });

  it('drops parts it does not know instead of guessing', () => {
    expect(decode('#flu.RAP~xyz.RAP~hz.ZZZ~cov.RAP.2027')).toEqual([
      { vaccine: 'influenza', recommended: 'recommended', pharmacy: 'allowed', coverage: 'covered_pharmacy', next: null },
    ]);
    expect(decode('')).toEqual([]);
  });

  it('builds an all-day calendar event with a reminder the day before', () => {
    const cal = ics({ ...items[1]!, next: '2027-01-02' }, 'fr');
    expect(cal).toContain('DTSTART;VALUE=DATE:20270102\r\n');
    expect(cal).toContain('DTEND;VALUE=DATE:20270103\r\n');
    expect(cal).toContain('TRIGGER:-P1D\r\n');
    expect(cal).toContain(`SUMMARY:${LABELS.fr.reminder}: ${LABELS.fr.vaccine.dtp_booster}\r\n`);
    expect(cal.startsWith('BEGIN:VCALENDAR\r\n') && cal.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('crosses a month end and a year end in the event end date', () => {
    expect(ics({ ...items[1]!, next: '2026-12-31' }, 'de')).toContain('DTEND;VALUE=DATE:20270101\r\n');
  });

  it('has every verdict label in every language', () => {
    for (const L of Object.values(LABELS)) {
      for (const k of ['recommended', 'optional_on_request', 'not_recommended', 'due_later', 'needs_info'])
        expect(L.rec[k], k).toBeTruthy();
      for (const k of ['allowed', 'doctor_needed', 'followup_doses_only', 'needs_info']) expect(L.pha[k], k).toBeTruthy();
      for (const k of ['covered_pharmacy', 'covered_with_medical_order', 'not_covered', 'needs_info'])
        expect(L.pay[k], k).toBeTruthy();
    }
    expect(tone('doctor_needed')).toBe('no');
    expect(tone('needs_info')).toBe('open');
  });

  it('writes the next date in the patient\'s language and leaves a non-date as it is', () => {
    expect(longDate('2027-01-02', 'fr')).toBe('2 janvier 2027');
    expect(longDate('2027-01-02', 'de')).toBe('2. Januar 2027');
    expect(longDate('bald', 'de')).toBe('bald');
  });

  it('ships the same code to the public page as the counter uses', () => {
    const src = readFileSync(resolve(__dirname, 'patientLink.js'), 'utf8');
    const pub = readFileSync(resolve(__dirname, '../../../public/p/patient.js'), 'utf8');
    expect(pub).toBe(src);
  });
});

describe('unbrand', () => {
  it('removes product names and the gaps they leave', () => {
    expect(unbrand('Zwei Dosen Shingrix® im Abstand von 2 Monaten.')).toBe('Zwei Dosen im Abstand von 2 Monaten.');
    expect(unbrand('Impfstoff (Prevenar 20) empfohlen.')).toBe('Impfstoff empfohlen.');
    expect(unbrand('Recommandé chaque année dès 65 ans.')).toBe('Recommandé chaque année dès 65 ans.');
  });
});
