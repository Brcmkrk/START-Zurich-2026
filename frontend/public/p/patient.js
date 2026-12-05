// The public patient page and the counter share this file: the QR code's # fragment holds only vaccines, verdicts and
// the next date (no name, age, canton or condition), and this code reads it back and builds the calendar reminder.
// A next date that holds only if the vaccine is given today carries a trailing 't' (hz.RAP.20270205t); a vaccine whose
// first dose is the doctor's while the pharmacy gives follow-up doses carries '.d' (dtp.RFM.d).
// Plain ES module, no dependencies, so the page works as a static file anywhere.

const VAC = { influenza: 'flu', herpes_zoster: 'hz', covid19: 'cov', dtp_booster: 'dtp', rsv: 'rsv',
  pneumococcal: 'pnc', meningococcal_acwy: 'men', tbe: 'tbe' };
const REC = { recommended: 'R', optional_on_request: 'O', not_recommended: 'N', due_later: 'L', needs_info: 'Q' };
// L: the canton allows it, but not today (a severe acute illness); older links never carry it
const PHA = { allowed: 'A', doctor_needed: 'D', followup_doses_only: 'F', needs_info: 'Q', due_later: 'L' };
const PAY = { covered_pharmacy: 'P', covered_with_medical_order: 'M', not_covered: 'N', needs_info: 'Q' };
const inv = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const VAC_I = inv(VAC), REC_I = inv(REC), PHA_I = inv(PHA), PAY_I = inv(PAY);
/** Own keys only: 'toString' or '__proto__' must never resolve to a built-in. */
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

/** [{vaccine, recommended, pharmacy, coverage, next, ifToday?}] -> 'flu.RAP~hz.RDM.20270110' */
export function encode(items) {
  return items
    .filter((x) => own(VAC, x.vaccine))
    .map((x) => {
      const code =
        own(VAC, x.vaccine) + '.' + (own(REC, x.recommended) ?? 'Q') + (own(PHA, x.pharmacy) ?? 'Q') + (own(PAY, x.coverage) ?? 'Q');
      const dated = /^\d{4}-\d{2}-\d{2}$/.test(x.next ?? '') ? code + '.' + x.next.replaceAll('-', '') + (x.ifToday ? 't' : '') : code;
      return x.doctor ? dated + '.d' : dated;
    })
    .join('~');
}

/** The inverse of encode; anything it does not know is dropped, never guessed. */
export function decode(fragment) {
  const out = [];
  for (const part of String(fragment || '').replace(/^#/, '').split('~')) {
    const m = /^([a-z]+)\.([A-Z])([A-Z])([A-Z])(?:\.(\d{8})(t?))?(\.d)?$/.exec(part);
    if (!m || !own(VAC_I, m[1]) || !own(REC_I, m[2]) || !own(PHA_I, m[3]) || !own(PAY_I, m[4])) continue;
    const next = m[5] ? `${m[5].slice(0, 4)}-${m[5].slice(4, 6)}-${m[5].slice(6)}` : null;
    let item = { vaccine: VAC_I[m[1]], recommended: REC_I[m[2]], pharmacy: PHA_I[m[3]], coverage: PAY_I[m[4]], next };
    if (m[6] && next) item = { ...item, ifToday: true };
    if (m[7]) item = { ...item, doctor: true };
    out.push(item);
  }
  return out;
}

export const LABELS = {
  de: {
    pha: {"allowed": "Hier in der Apotheke", "doctor_needed": "In der Arztpraxis", "followup_doses_only": "Folgedosen hier", "needs_info": "Offen", "due_later": "Später, heute nicht"},
    pay: {"covered_pharmacy": "Grundversicherung", "covered_with_medical_order": "Grundversicherung, mit Rezept", "not_covered": "Sie selbst", "needs_info": "Offen"},
    stub: "Auf dem Handy",
    title: "Ihre Impfübersicht", lead: "Das sind allgemeine Informationen aus offiziellen Schweizer Quellen; die Apothekerin oder der Apotheker entscheidet.",
    vaccine: { influenza: "Grippe", herpes_zoster: "Gürtelrose", covid19: "Covid-19", dtp_booster: "Tetanus, Diphtherie, Keuchhusten (Auffrischung)", rsv: "RSV", pneumococcal: "Pneumokokken", meningococcal_acwy: "Meningokokken ACWY", tbe: "FSME (Zeckenimpfung)" },
    rec: { recommended: "Empfohlen", optional_on_request: "Möglich auf Wunsch", not_recommended: "Nicht empfohlen", due_later: "Später fällig", needs_info: "Noch offen" },
    where: "Wo", pays: "Wer bezahlt", next: "Nächster Termin", none: "Kein weiterer Termin", from2027: "Ab 1. Januar 2027",
    ifToday: "falls heute geimpft", doctor: "Termin in der Arztpraxis vereinbaren", open: "Noch offen, die Apotheke klärt das mit Ihnen",
    about: { recommended: "Diese Impfung wird Ihnen empfohlen.", due_now: "Diese Impfung wird Ihnen jetzt empfohlen.", booster_due: "Eine Auffrischimpfung ist jetzt fällig.",
      catch_up: "Eine fehlende Impfung kann jetzt nachgeholt werden.", up_to_date: "Nach Ihren Angaben ist jetzt keine Impfung fällig.",
      due_later: "Diese Impfung ist erst später fällig.", not_recommended: "Diese Impfung wird Ihnen derzeit nicht empfohlen.",
      info_missing: "Dafür fehlt noch eine Angabe. Die Apotheke klärt das mit Ihnen.", doctor_needed: "Bitte besprechen Sie diese Impfung in einer Arztpraxis.",
      on_request: "Diese Impfung ist auf Ihren Wunsch möglich." },
    calendar: "In den Kalender (.ics)",
    sourceWord: "Quelle", sep: ": ", pageWord: "S.", docs: {},
    source: "Quelle: Schweizerischer Impfplan 2026 (BAG/EKIF)", scan: "Mit dem Handy scannen, um dies zu sehen und eine Kalendererinnerung hinzuzufügen.",
    ics: "Kalendererinnerung hinzufügen", calQr: "Mit dem Handy scannen: Termin in den Kalender", reminder: "Impfung", empty: "Dieser Link enthält keine Informationen.",
    appt: "Ihr Impftermin", apptSummary: "Impfung in der Apotheke", apptIcs: "Impftermin in den Kalender eintragen", at: "um",
  },
  fr: {
    pha: {"allowed": "Ici, en pharmacie", "doctor_needed": "Chez le médecin", "followup_doses_only": "Doses suivantes ici", "needs_info": "Ouvert", "due_later": "Plus tard, pas aujourd’hui"},
    pay: {"covered_pharmacy": "Assurance de base", "covered_with_medical_order": "Assurance de base, sur ordonnance", "not_covered": "Vous-même", "needs_info": "Ouvert"},
    stub: "Sur votre téléphone",
    title: "Votre résumé de vaccination", lead: "Ces informations générales viennent de sources suisses officielles ; la pharmacienne ou le pharmacien décide.",
    vaccine: { influenza: "Grippe", herpes_zoster: "Zona", covid19: "Covid-19", dtp_booster: "Rappel tétanos, diphtérie, coqueluche", rsv: "VRS", pneumococcal: "Pneumocoques", meningococcal_acwy: "Méningocoques ACWY", tbe: "Encéphalite à tiques (FSME)" },
    rec: { recommended: "Recommandé", optional_on_request: "Possible sur demande", not_recommended: "Non recommandé", due_later: "À faire plus tard", needs_info: "Encore ouvert" },
    where: "Où", pays: "Qui paie", next: "Prochaine date", none: "Pas d’autre date", from2027: "Dès le 1er janvier 2027",
    ifToday: "si la vaccination est faite aujourd’hui", doctor: "Prendre rendez-vous chez le médecin", open: "Encore ouvert, la pharmacie le clarifie avec vous",
    about: { recommended: "Ce vaccin vous est recommandé.", due_now: "Ce vaccin vous est recommandé maintenant.", booster_due: "Un rappel est à faire maintenant.",
      catch_up: "Une vaccination manquante peut être rattrapée maintenant.", up_to_date: "D’après vos indications, aucune vaccination n’est à faire maintenant.",
      due_later: "Ce vaccin n’est à faire que plus tard.", not_recommended: "Ce vaccin ne vous est pas recommandé actuellement.",
      info_missing: "Il manque encore une information. La pharmacie la clarifie avec vous.", doctor_needed: "Veuillez discuter de ce vaccin chez un médecin.",
      on_request: "Ce vaccin est possible si vous le souhaitez." },
    calendar: "Dans le calendrier (.ics)",
    sourceWord: "Source", sep: " : ", pageWord: "p.",
    // The pack holds a French edition of the plan only (same page for the cited chapters); the other documents are
    // German, so the sheet names them in French and says they are in German, never with an invented official title.
    docs: {
      D01: "Plan de vaccination suisse 2026 (OFSP/CFV), état : février 2026",
      D02: "Document de référence de l’OFSP sur les vaccinations prophylactiques (art. 12a OPAS), version du 1er janvier 2027, en allemand",
      D03: "Commentaire de l’OFSP sur les modifications de l’OPAS du 9 juin 2026, publié le 24.06.2026, en allemand",
      D04: "pharmaSuisse, vaccinations autorisées en pharmacie par canton, état au 11.11.2026, en allemand",
      D05: "Recommandations de l’OFSP et de la CFV pour la vaccination et l’immunisation contre le VRS, mise à jour 2026 (Bulletin de l’OFSP), publiées le 29.09.2026, en allemand",
      T01: "Tableau cantonal des vaccinations en pharmacie, état au 02.12.2026",
    },
    source: "Source : Plan de vaccination suisse 2026 (OFSP/CFV)", scan: "Scannez pour voir cette page sur votre téléphone et ajouter un rappel au calendrier.",
    ics: "Ajouter un rappel au calendrier", calQr: "Scanner avec le téléphone : rendez-vous dans le calendrier", reminder: "Vaccination", empty: "Ce lien ne contient aucune information.",
    appt: "Votre rendez-vous de vaccination", apptSummary: "Vaccination à la pharmacie", apptIcs: "Ajouter le rendez-vous au calendrier", at: "à",
  },
  en: {
    pha: {"allowed": "Here, at the pharmacy", "doctor_needed": "At the doctor", "followup_doses_only": "Follow-up doses here", "needs_info": "Open", "due_later": "Later, not today"},
    pay: {"covered_pharmacy": "Basic insurance", "covered_with_medical_order": "Basic insurance, with a prescription", "not_covered": "You", "needs_info": "Open"},
    stub: "On your phone",
    title: "Your vaccination summary", lead: "This is general information from official Swiss sources; the pharmacist decides.",
    vaccine: { influenza: "Flu", herpes_zoster: "Shingles", covid19: "Covid-19", dtp_booster: "Tetanus, diphtheria, whooping cough booster", rsv: "RSV", pneumococcal: "Pneumococcal disease", meningococcal_acwy: "Meningococcal ACWY", tbe: "Tick-borne encephalitis" },
    rec: { recommended: "Recommended", optional_on_request: "Optional, on request", not_recommended: "Not recommended", due_later: "Due later", needs_info: "Still open" },
    where: "Where", pays: "Who pays", next: "Next date", none: "No further date", from2027: "From 1 January 2027",
    ifToday: "if vaccinated today", doctor: "Make an appointment with a doctor", open: "Still open, the pharmacy will clarify it with you",
    about: { recommended: "This vaccination is recommended for you.", due_now: "This vaccination is recommended for you now.", booster_due: "A booster is due now.",
      catch_up: "A missing vaccination can be caught up now.", up_to_date: "From what you told us, no vaccination is due now.",
      due_later: "This vaccination is due only later.", not_recommended: "This vaccination is not recommended for you at the moment.",
      info_missing: "One piece of information is still missing. The pharmacy will clarify it with you.", doctor_needed: "Please discuss this vaccination with a doctor.",
      on_request: "This vaccination is possible if you wish." },
    calendar: "Add to calendar (.ics)",
    sourceWord: "Source", sep: ": ", pageWord: "p.",
    // No English edition is in the pack: every document is named in English and marked with the edition it cites.
    docs: {
      D01: "Swiss vaccination schedule 2026 (FOPH/FCV), as of February 2026, German and French editions",
      D02: "FOPH reference document on prophylactic vaccinations (Art. 12a KLV), version of 1 January 2027, in German",
      D03: "FOPH commentary on the KLV amendments of 9 June 2026, published 24.06.2026, in German",
      D04: "pharmaSuisse, vaccinations allowed in pharmacies by canton, as of 11.11.2026, in German",
      D05: "FOPH/FCV recommendations for vaccination and immunisation against RSV, 2026 update (FOPH Bulletin), published 29.09.2026, in German",
      T01: "Cantonal table of vaccinations in pharmacies, as of 02.12.2026",
    },
    source: "Source: Swiss vaccination schedule 2026 (FOPH/FCV)", scan: "Scan to see this on your phone and add a calendar reminder.",
    ics: "Add a calendar reminder", calQr: "Scan with your phone: the date goes into your calendar", reminder: "Vaccination", empty: "This link holds no information.",
    appt: "Your vaccination appointment", apptSummary: "Vaccination at the pharmacy", apptIcs: "Add the appointment to your calendar", at: "at",
  },
};

/**
 * The source line under a vaccine on the sheet, in the sheet's language: the document, its edition and the page.
 * German sheets name the document as the engine cites it; French and English sheets name it in their language and
 * say when it exists only in German. Without a citation, the general source.
 */
export function sourceLine(cite, lang) {
  const L = LABELS[lang];
  if (!cite) return L.source;
  const doc = lang === "de" ? [cite.title, cite.version].filter(Boolean).join(", ") : own(L.docs, cite.doc_id) ?? cite.title;
  if (!doc) return L.source;
  // a French sheet of a French answer gives the page of the French plan the engine located (Citation.page_local)
  const page = lang === "fr" && cite.doc_local && cite.page_local ? cite.page_local : cite.page;
  return `${L.sourceWord}${L.sep}${doc}${page ? `, ${L.pageWord} ${page}` : ""}`;
}

// RFC 5545 pieces shared by the next-dose reminder and the appointment
const vevent = (summary, start, end) => ['BEGIN:VEVENT', `SUMMARY:${summary}`, start, end, 'END:VEVENT'].join('\r\n');
const valarm = (summary, trigger) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${summary}`, `TRIGGER:${trigger}`, 'END:VALARM'];
/** A calendar file with one event: uid, stamp day (YYYYMMDD), its start and end lines, and one reminder per trigger. */
const calendar = (uid, day, start, end, summary, triggers) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//VaxGuide CH//patient page//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${uid}@vaxguide.ch`, `DTSTAMP:${day}T080000Z`, start, end, `SUMMARY:${summary}`,
    ...triggers.flatMap((t) => valarm(summary, t)), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');

/** An all-day calendar event on the next date, with a reminder the day before (RFC 5545). */
export function ics(item, lang) {
  const L = LABELS[lang];
  const d = item.next.replaceAll('-', '');
  const end = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6) + 1)).toISOString().slice(0, 10).replaceAll('-', '');
  return calendar(`${item.vaccine}-${d}`, d, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${end}`, `${L.reminder}: ${L.vaccine[item.vaccine]}`, ['-P1D']);
}

/**
 * The text of a calendar QR code for one vaccine's next date: one event, which a phone's camera offers to add to the
 * calendar without opening a page or a network. A timed event at 09:00 local time, because some camera apps add no
 * all-day event from a code; no name and no other personal data, as in the .ics file.
 */
export function veventQr(item, lang) {
  const L = LABELS[lang];
  const d = item.next.replaceAll('-', '');
  return vevent(`${L.reminder}: ${L.vaccine[item.vaccine]}`, `DTSTART:${d}T090000`, `DTEND:${d}T091500`);
}

// ---- the vaccination appointment ------------------------------------------------------------------------------
// The day and time the pharmacist gives the person for the vaccination itself, and the vaccines given then. In the
// fragment it is one more part, '@202612070900.flu.hz' (local date and time, no zone); pages that do not know it
// drop it like any other unknown part.

const APPT = /^@(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})((?:\.[a-z]+)+)$/;

/** True for a real calendar day and a time of day (2026-02-30 and 24:00 are not). */
function realDayTime(y, mo, d, h, mi) {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d && h < 24 && mi < 60;
}

/** {date: 'YYYY-MM-DD', time: 'HH:MM', vaccines: [VaccineId]} -> '@202612070900.flu.hz'; '' when anything is missing. */
export function encodeAppointment(a) {
  if (!a) return '';
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.date ?? '');
  const tm = /^(\d{2}):(\d{2})$/.exec(a.time ?? '');
  const vs = (a.vaccines ?? []).filter((v) => own(VAC, v)).map((v) => own(VAC, v));
  if (!dm || !tm || !vs.length || !realDayTime(+dm[1], +dm[2], +dm[3], +tm[1], +tm[2])) return '';
  return `@${dm[1]}${dm[2]}${dm[3]}${tm[1]}${tm[2]}.${vs.join('.')}`;
}

/** The appointment in a fragment, or null; a part with an impossible date or an unknown vaccine is dropped. */
export function decodeAppointment(fragment) {
  for (const part of String(fragment || '').replace(/^#/, '').split('~')) {
    const m = APPT.exec(part);
    if (!m || !realDayTime(+m[1], +m[2], +m[3], +m[4], +m[5])) continue;
    const codes = m[6].slice(1).split('.');
    if (!codes.every((c) => own(VAC_I, c))) continue;
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}`, vaccines: codes.map((c) => VAC_I[c]) };
  }
  return null;
}

/** The appointment's title in the patient's language: where, and which vaccines (sheet, phone page and calendar). */
export function appointmentSummary(a, lang) {
  const L = LABELS[lang];
  return `${L.apptSummary}: ${a.vaccines.map((v) => L.vaccine[v] ?? v).join(', ')}`;
}

/** Start and end of the appointment as local floating times (20261207T090000), the end 30 minutes later. */
function apptTimes(a) {
  const [y, mo, d] = a.date.split('-').map(Number);
  const [h, mi] = a.time.split(':').map(Number);
  const f = (t) => t.toISOString().slice(0, 19).replace(/[-:]/g, '');
  return [f(new Date(Date.UTC(y, mo - 1, d, h, mi))), f(new Date(Date.UTC(y, mo - 1, d, h, mi + 30)))];
}

/** The appointment as a calendar file (RFC 5545): local time, reminders the day before and two hours before. */
export function appointmentIcs(a, lang) {
  const [start, end] = apptTimes(a);
  return calendar(`appointment-${start}-${a.vaccines.join('-')}`, start.slice(0, 8), `DTSTART:${start}`, `DTEND:${end}`,
    appointmentSummary(a, lang), ['-P1D', '-PT2H']);
}

/** The text of the appointment's calendar QR code: one event a phone's camera adds without a page or a network. */
export function appointmentQr(a, lang) {
  const [start, end] = apptTimes(a);
  return vevent(appointmentSummary(a, lang), `DTSTART:${start}`, `DTEND:${end}`);
}

/** 'Monday, 7 December 2026 at 09:00' in the patient's language. */
export function appointmentLine(a, lang) {
  const [y, mo, d] = a.date.split('-').map(Number);
  const day = new Intl.DateTimeFormat(lang + '-CH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(Date.UTC(y, mo - 1, d));
  return `${day} ${LABELS[lang].at} ${a.time}`;
}

/**
 * The next-date line for the patient: the date (with "if vaccinated today" when it holds only then), else where to go
 * (a doctor's appointment), else still open, else no further date. Shared by the sheet and the public page.
 */
export function nextLine(item, lang) {
  const L = LABELS[lang];
  if (/^\d{4}-\d{2}-\d{2}$/.test(item.next ?? '')) return { date: longDate(item.next, lang), note: item.ifToday ? L.ifToday : null };
  if (item.pharmacy === 'doctor_needed' || item.doctor) return { date: L.doctor, note: null };
  if (item.recommended === 'needs_info') return { date: L.open, note: null };
  return { date: L.none, note: null };
}

/**
 * The date the sheet and the QR code give as the next one, from the engine's verdict and the decision's date. A
 * next_due on or before that date is a dose already due (the engine sends the date it fell due, 2010-05-01 for an
 * overdue booster), not an appointment ahead: the sheet then gives the date that follows a dose given today (I2),
 * marked so, and without I2 the decision's date, when the dose is due.
 */
export function sheetNext(v, today) {
  const due = v.next_due ?? null;
  if (due && (!today || due > today)) return { next: due };
  if (v.next_if_given_today) return { next: v.next_if_given_today, ifToday: true };
  return { next: due ? (today ?? due) : null };
}

/**
 * Which plain sentence the patient reads for a vaccine. The verdict decides (on request, not recommended, later,
 * open); the status only says more about a recommended one (a booster, a catch-up, already up to date, now), so the
 * sentence never says "recommended" under a verdict that is not.
 */
export function aboutKey(recommended, status) {
  if (recommended === 'optional_on_request') return 'on_request';
  if (recommended === 'not_recommended') return 'not_recommended';
  if (recommended === 'due_later') return 'due_later';
  if (recommended === 'needs_info') return 'info_missing';
  if (recommended !== 'recommended') return null;
  if (['due_now', 'booster_due', 'catch_up', 'up_to_date', 'due_later', 'doctor_needed'].includes(status)) return status;
  return 'recommended';
}

/** Colour family of a verdict value, shared by the sheet and the public page. */
const TONE = { recommended: 'yes', allowed: 'yes', covered_pharmacy: 'yes', optional_on_request: 'cond',
  followup_doses_only: 'cond', covered_with_medical_order: 'cond', not_recommended: 'no', doctor_needed: 'no',
  not_covered: 'no', due_later: 'later' };
export const tone = (value) => own(TONE, value) ?? 'open';

/** '2027-01-02' -> '2 janvier 2027' in the given language; anything that is not an ISO date is returned as is. */
export function longDate(iso, lang) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return iso;
  return new Intl.DateTimeFormat(lang + '-CH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}
