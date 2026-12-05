// The public patient page and the counter share this file: the QR code's # fragment holds only vaccines, verdicts and
// the next date (no name, age, canton or condition), and this code reads it back and builds the calendar reminder.
// Plain ES module, no dependencies, so the page works as a static file anywhere.

export const VAC = { influenza: 'flu', herpes_zoster: 'hz', covid19: 'cov', dtp_booster: 'dtp', rsv: 'rsv',
  pneumococcal: 'pnc', meningococcal_acwy: 'men', tbe: 'tbe' };
export const REC = { recommended: 'R', optional_on_request: 'O', not_recommended: 'N', due_later: 'L', needs_info: 'Q' };
export const PHA = { allowed: 'A', doctor_needed: 'D', followup_doses_only: 'F', needs_info: 'Q' };
export const PAY = { covered_pharmacy: 'P', covered_with_medical_order: 'M', not_covered: 'N', needs_info: 'Q' };
const inv = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const VAC_I = inv(VAC), REC_I = inv(REC), PHA_I = inv(PHA), PAY_I = inv(PAY);
/** Own keys only: 'toString' or '__proto__' must never resolve to a built-in. */
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

/** [{vaccine, recommended, pharmacy, coverage, next}] -> 'flu.RAP~hz.RDM.20270110' */
export function encode(items) {
  return items
    .filter((x) => own(VAC, x.vaccine))
    .map((x) => {
      const code =
        own(VAC, x.vaccine) + '.' + (own(REC, x.recommended) ?? 'Q') + (own(PHA, x.pharmacy) ?? 'Q') + (own(PAY, x.coverage) ?? 'Q');
      return /^\d{4}-\d{2}-\d{2}$/.test(x.next ?? '') ? code + '.' + x.next.replaceAll('-', '') : code;
    })
    .join('~');
}

/** The inverse of encode; anything it does not know is dropped, never guessed. */
export function decode(fragment) {
  const out = [];
  for (const part of String(fragment || '').replace(/^#/, '').split('~')) {
    const m = /^([a-z]+)\.([A-Z])([A-Z])([A-Z])(?:\.(\d{8}))?$/.exec(part);
    if (!m || !own(VAC_I, m[1]) || !own(REC_I, m[2]) || !own(PHA_I, m[3]) || !own(PAY_I, m[4])) continue;
    const next = m[5] ? `${m[5].slice(0, 4)}-${m[5].slice(4, 6)}-${m[5].slice(6)}` : null;
    out.push({ vaccine: VAC_I[m[1]], recommended: REC_I[m[2]], pharmacy: PHA_I[m[3]], coverage: PAY_I[m[4]], next });
  }
  return out;
}

export const LABELS = {
  de: {
    big: {"pha": {"allowed": "Hier in der Apotheke", "doctor_needed": "In der Arztpraxis", "followup_doses_only": "Folgedosen hier", "needs_info": "Offen"}, "pay": {"covered_pharmacy": "Grundversicherung", "covered_with_medical_order": "Grundversicherung, mit Rezept", "not_covered": "Sie selbst", "needs_info": "Offen"}},
    stub: "Auf dem Handy",
    title: "Ihre Impfübersicht", lead: "Das sind allgemeine Informationen aus offiziellen Schweizer Quellen; die Apothekerin oder der Apotheker entscheidet.",
    vaccine: { influenza: "Grippe", herpes_zoster: "Gürtelrose", covid19: "Covid-19", dtp_booster: "Tetanus, Diphtherie, Keuchhusten (Auffrischung)", rsv: "RSV", pneumococcal: "Pneumokokken", meningococcal_acwy: "Meningokokken ACWY", tbe: "FSME (Zeckenimpfung)" },
    rec: { recommended: "Empfohlen", optional_on_request: "Möglich auf Wunsch", not_recommended: "Nicht empfohlen", due_later: "Später fällig", needs_info: "Noch offen" },
    pha: { allowed: "In dieser Apotheke", doctor_needed: "In der Arztpraxis", followup_doses_only: "Nur Folgedosen in der Apotheke", needs_info: "Noch offen" },
    pay: { covered_pharmacy: "Die Grundversicherung bezahlt", covered_with_medical_order: "Die Grundversicherung bezahlt mit ärztlichem Rezept", not_covered: "Sie bezahlen selbst", needs_info: "Noch offen" },
    where: "Wo", pays: "Wer bezahlt", next: "Nächster Termin", none: "Kein weiterer Termin", from2027: "Ab 1. Januar 2027",
    sourceWord: "Quelle", source: "Quelle: Schweizerischer Impfplan 2026 (BAG/EKIF)", scan: "Mit dem Handy scannen, um dies zu sehen und eine Kalendererinnerung hinzuzufügen.",
    ics: "Kalendererinnerung hinzufügen", reminder: "Impfung", empty: "Dieser Link enthält keine Informationen.",
  },
  fr: {
    big: {"pha": {"allowed": "Ici, en pharmacie", "doctor_needed": "Chez le médecin", "followup_doses_only": "Doses suivantes ici", "needs_info": "Ouvert"}, "pay": {"covered_pharmacy": "Assurance de base", "covered_with_medical_order": "Assurance de base, sur ordonnance", "not_covered": "Vous-même", "needs_info": "Ouvert"}},
    stub: "Sur votre téléphone",
    title: "Votre résumé de vaccination", lead: "Ces informations générales viennent de sources suisses officielles ; la pharmacienne ou le pharmacien décide.",
    vaccine: { influenza: "Grippe", herpes_zoster: "Zona", covid19: "Covid-19", dtp_booster: "Rappel tétanos, diphtérie, coqueluche", rsv: "VRS", pneumococcal: "Pneumocoques", meningococcal_acwy: "Méningocoques ACWY", tbe: "Encéphalite à tiques (FSME)" },
    rec: { recommended: "Recommandé", optional_on_request: "Possible sur demande", not_recommended: "Non recommandé", due_later: "À faire plus tard", needs_info: "Encore ouvert" },
    pha: { allowed: "Dans cette pharmacie", doctor_needed: "Chez le médecin", followup_doses_only: "Seulement les doses suivantes en pharmacie", needs_info: "Encore ouvert" },
    pay: { covered_pharmacy: "L’assurance de base paie", covered_with_medical_order: "L’assurance de base paie avec une ordonnance du médecin", not_covered: "Vous payez vous-même", needs_info: "Encore ouvert" },
    where: "Où", pays: "Qui paie", next: "Prochaine date", none: "Pas d’autre date", from2027: "Dès le 1er janvier 2027",
    sourceWord: "Source", source: "Source : Plan de vaccination suisse 2026 (OFSP/CFV)", scan: "Scannez pour voir cette page sur votre téléphone et ajouter un rappel au calendrier.",
    ics: "Ajouter un rappel au calendrier", reminder: "Vaccination", empty: "Ce lien ne contient aucune information.",
  },
  en: {
    big: {"pha": {"allowed": "Here, at the pharmacy", "doctor_needed": "At the doctor", "followup_doses_only": "Follow-up doses here", "needs_info": "Open"}, "pay": {"covered_pharmacy": "Basic insurance", "covered_with_medical_order": "Basic insurance, with a prescription", "not_covered": "You", "needs_info": "Open"}},
    stub: "On your phone",
    title: "Your vaccination summary", lead: "This is general information from official Swiss sources; the pharmacist decides.",
    vaccine: { influenza: "Flu", herpes_zoster: "Shingles", covid19: "Covid-19", dtp_booster: "Tetanus, diphtheria, whooping cough booster", rsv: "RSV", pneumococcal: "Pneumococcal disease", meningococcal_acwy: "Meningococcal ACWY", tbe: "Tick-borne encephalitis" },
    rec: { recommended: "Recommended", optional_on_request: "Optional, on request", not_recommended: "Not recommended", due_later: "Due later", needs_info: "Still open" },
    pha: { allowed: "At this pharmacy", doctor_needed: "At the doctor", followup_doses_only: "Only follow-up doses at the pharmacy", needs_info: "Still open" },
    pay: { covered_pharmacy: "Basic health insurance pays", covered_with_medical_order: "Basic insurance pays with a doctor’s prescription", not_covered: "You pay yourself", needs_info: "Still open" },
    where: "Where", pays: "Who pays", next: "Next date", none: "No further date", from2027: "From 1 January 2027",
    sourceWord: "Source", source: "Source: Swiss vaccination schedule 2026 (FOPH/FCV)", scan: "Scan to see this on your phone and add a calendar reminder.",
    ics: "Add a calendar reminder", reminder: "Vaccination", empty: "This link holds no information.",
  },
};

/** An all-day calendar event on the next date, with a reminder the day before (RFC 5545). */
export function ics(item, lang) {
  const L = LABELS[lang] ?? LABELS.de;
  const d = item.next.replaceAll('-', '');
  const end = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6) + 1)).toISOString().slice(0, 10).replaceAll('-', '');
  const summary = `${L.reminder}: ${L.vaccine[item.vaccine]}`;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//VaxGuide CH//patient page//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${item.vaccine}-${d}@vaxguide.ch`, `DTSTAMP:${d}T080000Z`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${end}`,
    `SUMMARY:${summary}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${summary}`, 'TRIGGER:-P1D', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

/** Colour family of a verdict value, shared by the sheet and the public page. */
const TONE = { recommended: 'yes', allowed: 'yes', covered_pharmacy: 'yes', optional_on_request: 'cond',
  followup_doses_only: 'cond', covered_with_medical_order: 'cond', not_recommended: 'no', doctor_needed: 'no',
  not_covered: 'no', due_later: 'later' };
export const tone = (value) => own(TONE, value) ?? 'open';
