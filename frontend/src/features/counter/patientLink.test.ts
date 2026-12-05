import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  aboutKey, appointmentIcs, appointmentLine, appointmentQr, decode, decodeAppointment, encode, encodeAppointment, ics, LABELS, longDate,
  nextLine, sheetNext, sourceLine, tone, veventQr,
} from './patientLink.js';
import { pointsToLan, pointsToLoopback, proposedAppointment, publicPageUrl, unbrand } from './PatientSheet';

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

  it('keeps "if vaccinated today" on a next date that holds only then (I2), and only on a date', () => {
    const hz = { vaccine: 'herpes_zoster', recommended: 'recommended', pharmacy: 'allowed', coverage: 'not_covered', next: '2027-02-05', ifToday: true };
    expect(encode([hz])).toBe('hz.RAN.20270205t');
    expect(decode(`#${encode([hz, ...items])}`)).toEqual([hz, ...items]);
    expect(encode([{ ...hz, next: null }])).toBe('hz.RAN');
    expect(decode('#hz.RAN.t')).toEqual([]);
  });

  it('says the next step in plain words: a date (if vaccinated today), a doctor, still open, or none', () => {
    const base = { vaccine: 'dtp_booster', recommended: 'recommended', pharmacy: 'allowed', coverage: 'covered_pharmacy', next: null };
    expect(nextLine({ ...base, next: '2027-02-05', ifToday: true }, 'de')).toEqual({ date: '5. Februar 2027', note: 'falls heute geimpft' });
    expect(nextLine({ ...base, next: '2027-02-05' }, 'fr')).toEqual({ date: '5 février 2027', note: null });
    expect(nextLine({ ...base, pharmacy: 'doctor_needed' }, 'de').date).toBe('Termin in der Arztpraxis vereinbaren');
    expect(nextLine({ ...base, recommended: 'needs_info' }, 'en').date).toBe(LABELS.en.open);
    expect(nextLine(base, 'de').date).toBe('Kein weiterer Termin');
  });

  it('never gives a date already passed as the next one', () => {
    const today = '2026-12-05';
    // the engine's answer for a tetanus booster last given 2000-05-01: next_due is the date it fell due
    expect(sheetNext({ next_due: '2010-05-01', next_if_given_today: '2046-12-05' }, today)).toEqual({ next: '2046-12-05', ifToday: true });
    expect(sheetNext({ next_due: '2010-05-01', next_if_given_today: null }, today)).toEqual({ next: today });
    expect(sheetNext({ next_due: today, next_if_given_today: '2036-12-05' }, today)).toEqual({ next: '2036-12-05', ifToday: true });
    expect(sheetNext({ next_due: '2032-05-01', next_if_given_today: '2046-12-05' }, today)).toEqual({ next: '2032-05-01' });
    expect(sheetNext({ next_due: null, next_if_given_today: '2027-02-05' }, today)).toEqual({ next: '2027-02-05', ifToday: true });
    expect(sheetNext({ next_due: null }, today)).toEqual({ next: null });
  });

  it('has a plain sentence for every status in every language, with no abbreviation or German in French', () => {
    const statuses = ['recommended', 'due_now', 'booster_due', 'catch_up', 'up_to_date', 'due_later', 'not_recommended', 'info_missing', 'doctor_needed', 'on_request'];
    for (const [lang, L] of Object.entries(LABELS)) {
      for (const k of statuses) {
        expect(L.about[k], `${lang} ${k}`).toBeTruthy();
        expect(L.about[k], `${lang} ${k}`).not.toMatch(/dTpa|\bdT\b|\+0|\u2014/);
      }
      for (const k of ['ifToday', 'doctor', 'open', 'calendar'] as const) expect(L[k]).toBeTruthy();
    }
    expect(Object.values(LABELS.fr.about).join(' ')).not.toMatch(/Impf|Arzt|fällig/);
  });

  it('never calls a vaccine recommended under a verdict that is not', () => {
    // the contract example: influenza due now, but recommended only on request
    expect(aboutKey('optional_on_request', 'due_now')).toBe('on_request');
    expect(aboutKey('not_recommended', 'due_now')).toBe('not_recommended');
    expect(aboutKey('needs_info', 'info_missing')).toBe('info_missing');
    expect(aboutKey('recommended', 'booster_due')).toBe('booster_due');
    expect(aboutKey('recommended', 'info_missing')).toBe('recommended');
    for (const [rec, status] of [['optional_on_request', 'due_now'], ['not_recommended', 'catch_up'], ['due_later', 'due_now']])
      for (const L of Object.values(LABELS)) expect(L.about[aboutKey(rec!, status!)!]).not.toMatch(/(?<!nicht )empfohlen\.|(?<!pas )recommandé\.|(?<!not )recommended for you/);
  });

  it('flags a QR code that points to this machine only', () => {
    expect(pointsToLoopback('http://localhost:4173/p/index.html')).toBe(true);
    expect(pointsToLoopback('http://127.0.0.1:5173/p/index.html')).toBe(true);
    expect(pointsToLoopback('http://192.168.1.20:4173/p/index.html')).toBe(false);
    expect(pointsToLoopback('not a url')).toBe(false);
  });

  it('points the QR code at the local-network copy only when the app runs on loopback', () => {
    const lan = 'http://192.168.1.20:5180/p/index.html';
    expect(publicPageUrl('http://localhost:5173', { VITE_PATIENT_LAN_URL: lan })).toBe(lan);
    expect(publicPageUrl('http://127.0.0.1:4173', { VITE_PATIENT_LAN_URL: lan })).toBe(lan);
    // opened through a real host, that host serves the page itself
    expect(publicPageUrl('https://vax.example.ch', { VITE_PATIENT_LAN_URL: lan })).toBe('https://vax.example.ch/p/index.html');
    // a host named for the page wins over both
    expect(publicPageUrl('http://localhost:5173', { VITE_PATIENT_PAGE_URL: 'https://p.example.ch/p/index.html', VITE_PATIENT_LAN_URL: lan })).toBe(
      'https://p.example.ch/p/index.html',
    );
    expect(publicPageUrl('http://localhost:5173', {})).toBe('http://localhost:5173/p/index.html');
    expect(pointsToLan(lan)).toBe(true);
    expect(pointsToLan('http://10.0.0.7:5180/p/index.html')).toBe(true);
    expect(pointsToLan('http://172.20.1.2:5180/p/index.html')).toBe(true);
    expect(pointsToLan('http://172.32.1.2:5180/p/index.html')).toBe(false);
    expect(pointsToLan('http://localhost:5173/p/index.html')).toBe(false);
    expect(pointsToLan('https://vax.example.ch/p/index.html')).toBe(false);
  });

  it('puts one calendar event with the next date, and nothing personal, into the calendar QR code', () => {
    const item = { vaccine: 'herpes_zoster', recommended: 'recommended', pharmacy: 'allowed', coverage: 'covered_pharmacy', next: '2027-02-05' };
    expect(veventQr(item, 'de')).toBe('BEGIN:VEVENT\r\nSUMMARY:Impfung: Gürtelrose\r\nDTSTART:20270205T090000\r\nDTEND:20270205T091500\r\nEND:VEVENT');
    expect(veventQr(item, 'en')).toContain('SUMMARY:Vaccination: Shingles');
    for (const lang of ['de', 'fr', 'en'] as const) expect(LABELS[lang].calQr).toBeTruthy();
  });

  it('ships the same code to the public page as the counter uses', () => {
    const src = readFileSync(resolve(__dirname, 'patientLink.js'), 'utf8');
    const pub = readFileSync(resolve(__dirname, '../../../public/p/patient.js'), 'utf8');
    expect(pub).toBe(src);
  });
});

describe('a postponed dose on the phone page', () => {
  it('keeps the pharmacy value due_later through the QR fragment, so the phone says later, not open', () => {
    const item = { vaccine: 'tbe', recommended: 'due_later', pharmacy: 'due_later', coverage: 'covered_pharmacy', next: null };
    expect(encode([item])).toBe('tbe.LLP');
    expect(decode(`#${encode([item])}`)).toEqual([item]);
    expect(LABELS.de.pha.due_later).toBe('Später, heute nicht');
  });
});

describe('unbrand', () => {
  it('removes product names and the gaps they leave', () => {
    expect(unbrand('Zwei Dosen Shingrix® im Abstand von 2 Monaten.')).toBe('Zwei Dosen im Abstand von 2 Monaten.');
    expect(unbrand('Impfstoff (Prevenar 20) empfohlen.')).toBe('Impfstoff empfohlen.');
    expect(unbrand('Recommandé chaque année dès 65 ans.')).toBe('Recommandé chaque année dès 65 ans.');
  });
});

describe('the source line in the patient language', () => {
  // the engine's documents as it cites them (backend/navigator/sources.py): id, German title and version
  const py = readFileSync(resolve(__dirname, '../../../../backend/navigator/sources.py'), 'utf8');
  const docs = [...py.matchAll(/"([DT]\d\d)": \{"title": "([^"]+)",[\s\S]*?"version": "([^"]+)"/g)].map((m) => ({
    doc_id: m[1]!,
    title: m[2]!,
    version: m[3]!,
  }));
  const GERMAN = /\b(Impfung|Impfungen|Impfplan|Empfehlungen|publiziert|Stand|vom|Erlaubte|Kantone|Referenzdokument|Kommentar|Tabelle|Kantonale|Schweizerischer|Änderungen)\b/;
  const MONTH: Record<string, { fr: string; en: string }> = {
    Januar: { fr: 'janvier', en: 'January' },
    Februar: { fr: 'février', en: 'February' },
  };

  it('reads every document the engine cites', () => {
    expect(docs.map((d) => d.doc_id)).toEqual(['D01', 'D02', 'D03', 'D04', 'D05', 'T01']);
  });

  it.each(['fr', 'en'] as const)('%s: every document is named in that language, with the engine edition date', (lang) => {
    for (const d of docs) {
      const line = sourceLine({ ...d, page: 4 }, lang);
      expect(line, d.doc_id).not.toMatch(GERMAN);
      expect(line, d.doc_id).not.toContain(d.title);
      const num = /\d{2}\.\d{2}\.\d{4}/.exec(d.version)?.[0];
      const named = /(\d+\.\s)?(Januar|Februar) (\d{4})/.exec(d.version);
      if (num) expect(line, d.doc_id).toContain(num);
      else if (named) {
        expect(line, d.doc_id).toContain(MONTH[named[2]!]![lang]);
        expect(line, d.doc_id).toContain(named[3]);
      } else throw new Error(`${d.doc_id}: no date in ${d.version}`);
      expect(line.endsWith(', p. 4'), d.doc_id).toBe(true);
    }
  });

  it('marks the documents the pack holds only in German', () => {
    for (const id of ['D02', 'D03', 'D04', 'D05']) {
      const d = docs.find((x) => x.doc_id === id)!;
      expect(sourceLine(d, 'fr')).toContain('en allemand');
      expect(sourceLine(d, 'en')).toContain('in German');
    }
  });

  it('the French sheet of a pregnant woman (pa-preg-fr) names the plan and the RSV recommendation in French', () => {
    const [d01, , , , d05] = docs;
    expect(sourceLine({ ...d01!, page: 26 }, 'fr')).toBe(
      'Source : Plan de vaccination suisse 2026 (OFSP/CFV), état : février 2026, p. 26',
    );
    expect(sourceLine({ ...d05!, page: 4 }, 'fr')).toMatch(/^Source : Recommandations de l’OFSP et de la CFV .*VRS.*, p\. 4$/);
  });

  it('German: the document as the engine cites it; no citation gives the general source', () => {
    const d01 = docs[0]!;
    expect(sourceLine({ ...d01, page: 15 }, 'de')).toBe('Quelle: Schweizerischer Impfplan 2026, Stand Februar 2026, S. 15');
    expect(sourceLine(null, 'fr')).toBe(LABELS.fr.source);
  });
});

describe('a first dose that is the doctor\'s (pa-preg-fr: pertussis in pregnancy, Vaud, follow-up doses only here)', () => {
  const preg = {
    vaccine: 'dtp_booster',
    recommended: 'recommended',
    pharmacy: 'followup_doses_only',
    coverage: 'covered_with_medical_order',
    next: null,
    doctor: true,
  };

  it('the next step is a doctor\'s appointment, never "no further date", on the sheet and the phone page', () => {
    expect(nextLine(preg, 'fr').date).toBe('Prendre rendez-vous chez le médecin');
    expect(nextLine(preg, 'de').date).toBe('Termin in der Arztpraxis vereinbaren');
    const [back] = decode(`#${encode([preg])}`);
    expect(back).toEqual(preg);
    expect(nextLine(back!, 'fr').date).toBe('Prendre rendez-vous chez le médecin');
  });

  it('older fragments without the flag read as before', () => {
    const { doctor, ...plain } = preg;
    expect(doctor).toBe(true);
    expect(decode('#dtp.RFM')).toEqual([plain]);
    expect(encode([plain])).toBe('dtp.RFM');
  });
});

describe('the vaccination appointment', () => {
  const appt = { date: '2026-12-07', time: '09:00', vaccines: ['influenza', 'herpes_zoster'] };

  it('travels in the QR fragment beside the vaccines, and older pages drop it', () => {
    const frag = `#${encode([{ vaccine: 'influenza', recommended: 'recommended', pharmacy: 'allowed', coverage: 'covered_pharmacy', next: null }])}~${encodeAppointment(appt)}`;
    expect(encodeAppointment(appt)).toBe('@202612070900.flu.hz');
    expect(decodeAppointment(frag)).toEqual(appt);
    expect(decode(frag)).toHaveLength(1);
  });

  it('carries no impossible date, no time past midnight and no unknown vaccine', () => {
    expect(encodeAppointment({ ...appt, date: '2026-02-30' })).toBe('');
    expect(encodeAppointment({ ...appt, time: '24:00' })).toBe('');
    expect(encodeAppointment({ ...appt, vaccines: [] })).toBe('');
    expect(encodeAppointment(null)).toBe('');
    expect(decodeAppointment('#@202602300900.flu')).toBeNull();
    expect(decodeAppointment('#@202612070900.flu.toString')).toBeNull();
    expect(decodeAppointment('#flu.RAP')).toBeNull();
  });

  it('is a timed calendar event at the given local time, with reminders the day before and two hours before', () => {
    const text = appointmentIcs(appt, 'de');
    expect(text).toContain('DTSTART:20261207T090000\r\n');
    expect(text).toContain('DTEND:20261207T093000\r\n');
    expect(text).toContain('SUMMARY:Impfung in der Apotheke: Grippe, Gürtelrose');
    expect(text).toContain('TRIGGER:-P1D');
    expect(text).toContain('TRIGGER:-PT2H');
    expect(appointmentIcs({ ...appt, time: '23:45' }, 'en')).toContain('DTEND:20261208T001500');
    const qr = appointmentQr(appt, 'fr');
    expect(qr).toBe('BEGIN:VEVENT\r\nSUMMARY:Vaccination à la pharmacie: Grippe, Zona\r\nDTSTART:20261207T090000\r\nDTEND:20261207T093000\r\nEND:VEVENT');
  });

  it('names the day in the patient language', () => {
    expect(appointmentLine(appt, 'en')).toBe('Monday, 7 December 2026 at 09:00');
    expect(appointmentLine(appt, 'de')).toBe('Montag, 7. Dezember 2026 um 09:00');
    expect(appointmentLine(appt, 'fr')).toMatch(/^lundi,? 7 décembre 2026 à 09:00$/);
  });

  it('has every appointment label in every language', () => {
    for (const l of ['de', 'fr', 'en'] as const) for (const k of ['appt', 'apptSummary', 'apptIcs', 'at'] as const) expect(LABELS[l][k]).toBeTruthy();
  });
});

describe('the appointment the sheet proposes', () => {
  it('is the next working day at 09:00, editable by the pharmacist', () => {
    expect(proposedAppointment('2026-12-04')).toEqual({ date: '2026-12-07', time: '09:00' }); // Friday -> Monday
    expect(proposedAppointment('2026-12-05')).toEqual({ date: '2026-12-07', time: '09:00' }); // Saturday -> Monday
    expect(proposedAppointment('2026-12-07')).toEqual({ date: '2026-12-08', time: '09:00' });
    expect(proposedAppointment('2026-12-31')).toEqual({ date: '2027-01-01', time: '09:00' });
  });
});
