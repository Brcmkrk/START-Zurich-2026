import { useEffect, useMemo, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { apiClient } from '../../lib/api/client';
import type { Decision, VaccineId } from '../../types/api';
import type { Lang } from './format';
import { patientBody, type Facts } from './model';
import {
  aboutKey, appointmentIcs, appointmentLine, appointmentQr, encode, encodeAppointment, ics, LABELS, longDate, nextLine, sheetNext,
  sourceLine, tone, veventQr, type Appointment, type LinkItem,
} from './patientLink.js';
import { Mark } from './Mark';

/** Product names never reach the patient's sheet: the engine's reasons may name one ('Shingrix'); the sheet says the vaccine. */
const BRANDS =
  /\b(?:shingrix|zostavax|boostrix(?:[\s-]?polio)?|revaxis|adacel|td-pur|ditanrix|tetravac|prevenar(?:\s?1[35]|\s?20)?|vaxneuvance|capvaxive|pneumovax(?:\s?23)?|apexxnar|arexvy|abrysvo|mresvia|beyfortus|comirnaty|spikevax|nuvaxovid|encepur(?:\s?n)?|fsme-immun(?:\s?cc)?|ticovac|nimenrix|menveo|menquadfi|vaxigrip(?:\s?tetra)?|influvac(?:\s?tetra)?|efluelda|fluad|fluarix|flucelvax|fluenz)\b(?:\s*®)?/giu;
export const unbrand = (s: string) =>
  s.replace(BRANDS, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').replace(/\s+([,.;:)])/g, '$1').trim();

/** The sheet's own styles travel inside it, so the screen, the PDF and the printout are one design. */
const SHEET_CSS = `
.ps { --ink:#0b0b0c; --ink-2:#3d4148; --accent:#1455c3; --yes:#0e7a43; --cond:#945800; --no:#b42318; --later:#475467;
  font-family: "Archivo Variable", "Helvetica Neue", Arial, sans-serif; color: var(--ink); font-feature-settings: 'tnum' 1; line-height: 1.3; }
.ps-head { display:flex; align-items:center; gap:10px; font-weight:800; font-size:26px; font-stretch:105%; padding-bottom:12px; border-bottom:6px solid var(--ink); }
.ps-head svg { width:34px; height:34px; flex:none; }
.ps-title { font-size:58px; line-height:0.98; font-weight:850; font-stretch:112%; letter-spacing:-0.02em; margin:18px 0 12px; }
.ps-lead { font-size:17px; font-weight:600; margin:0 0 18px; max-width:44ch; }
.ps-vac { display:grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap:0 22px; border-top:6px solid var(--ink); padding:16px 0 18px; break-inside:avoid; }
.ps-name { font-size:56px; line-height:0.95; font-weight:850; font-stretch:110%; letter-spacing:-0.02em; margin:0 0 8px; overflow-wrap:break-word; hyphens:auto; }
.ps-verdict { font-size:32px; line-height:1.02; font-weight:800; font-stretch:105%; margin:0 0 6px; }
.ps-why { font-size:15px; margin:0; }
.ps-facts { border-left:2px solid var(--ink); padding-left:18px; display:grid; gap:10px; align-content:center; margin:0; }
.ps-facts div { min-width:0; }
.ps-facts dt { font-size:13px; font-weight:600; color:var(--ink-2); }
.ps-facts dd { margin:0; font-size:21px; line-height:1.15; font-weight:800; overflow-wrap:break-word; hyphens:auto; }
.ps-facts dd small { display:block; font-size:13px; font-weight:500; color:var(--ink-2); margin-top:2px; }
.ps-src { grid-column:1 / -1; font-size:12px; color:var(--ink-2); margin:12px 0 0; }
.ps-facts dd small.ps-iftoday { font-weight:700; color:var(--ink); }
.yes { color:var(--yes); } .cond { color:var(--cond); } .no { color:var(--no); } .later { color:var(--later); } .open { color:var(--accent); }
.ps-stub { border-top:6px solid var(--ink); padding-top:16px; display:flex; align-items:center; gap:20px; }
.ps-qr { flex:none; width:128px; height:128px; }
.ps-qr svg { display:block; width:100%; height:100%; }
.ps-cal { display:flex; align-items:center; gap:8px; margin-top:8px; }
.ps-cal-qr { flex:none; width:84px; height:84px; }
.ps-cal-qr svg { display:block; width:100%; height:100%; }
.ps-cal small { font-size:12px; font-weight:600; color:var(--ink-2); line-height:1.2; }
.ps-appt { border-top:6px solid var(--ink); padding:16px 0 18px; display:flex; align-items:center; justify-content:space-between; gap:20px; break-inside:avoid; }
.ps-appt h3 { font-size:15px; font-weight:700; color:var(--ink-2); margin:0 0 4px; }
.ps-appt-when { font-size:32px; line-height:1.05; font-weight:850; font-stretch:108%; margin:0 0 6px; }
.ps-appt .ps-cal { margin-top:0; flex:none; max-width:200px; }
.ps-stub strong { font-size:30px; line-height:1.05; font-weight:850; font-stretch:108%; }
.ps-foot { display:flex; justify-content:space-between; gap:16px; font-size:12px; color:var(--ink-2); margin:14px 0 0; }
.ps-foot span:last-child { white-space:nowrap; }
@media (max-width: 620px) {
  .ps-title { font-size:32px; overflow-wrap:break-word; hyphens:auto; } .ps-name { font-size:34px; } .ps-verdict { font-size:24px; }
  .ps-vac { grid-template-columns: 1fr; }
  .ps-facts { border-left:0; padding-left:0; border-top:2px solid var(--ink); padding-top:12px; margin-top:12px; }
  .ps-stub strong { font-size:22px; }
  .ps-appt { flex-direction:column; align-items:flex-start; } .ps-appt-when { font-size:24px; }
}
@media print { .ps-vac { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); } .ps-facts { border-left:2px solid var(--ink); padding-left:18px; border-top:0; padding-top:0; margin-top:0; }
  .ps-title { font-size:50px; } .ps-name { font-size:50px; } }
`;

const PRINT_CSS = `@page { size: A4; margin: 14mm; } body { margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }`;

/** The app's @font-face rules, so the printout keeps the sheet's typeface. */
function fontFaces(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const r of Array.from(sheet.cssRules)) if (r instanceof CSSFontFaceRule) out.push(r.cssText);
    } catch {
      /* a cross-origin sheet: skip */
    }
  }
  return out.join('\n');
}

function printSheet(node: HTMLElement, title: string, lang: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(frame);
  const remove = () => frame.remove();
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) throw new Error('no frame');
    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>');
    doc.close();
    doc.documentElement.lang = lang;
    doc.title = title;
    const style = doc.createElement('style');
    style.textContent = `${fontFaces()}\n${PRINT_CSS}`;
    doc.head.appendChild(style);
    doc.body.appendChild(doc.importNode(node.cloneNode(true), true));
    win.addEventListener('afterprint', remove, { once: true });
    window.setTimeout(remove, 60_000);
    const go = () => {
      win.focus();
      win.print();
    };
    // Wait for the typeface, but never block the print on it.
    Promise.race([doc.fonts.ready, new Promise((r) => window.setTimeout(r, 1200))]).then(go, go);
  } catch {
    remove();
    window.print();
  }
}

/**
 * Controls of the sheet, in the patient's language; the sheet's own words come from LABELS, shared with the public page.
 * The button that opens it is the pharmacist's and follows the screen's language (locale key patientSheet.open).
 */
const SHEET: Record<Lang, Record<string, string>> = {
  de: { print: 'Drucken oder als PDF', close: 'Schliessen',
    loading: 'Wird in der Sprache der Person geladen', failed: 'Konnte nicht in dieser Sprache geladen werden.',
    reminders: 'Kalendererinnerung für die nächste Dosis',
    appt: 'Impftermin hier in der Apotheke', apptDate: 'Datum', apptTime: 'Uhrzeit',
    local: 'Der QR-Code zeigt auf diesen Rechner (localhost) und öffnet sich auf keinem Handy: Es wurde kein lokales Netz gefunden. Mit dem WLAN verbinden und die App neu starten, oder VITE_PATIENT_PAGE_URL setzen.',
    lan: 'Der QR-Code öffnet sich auf jedem Handy im selben WLAN wie dieser Rechner.' },
  fr: { print: 'Imprimer ou PDF', close: 'Fermer',
    loading: 'Chargement dans la langue de la personne', failed: 'Impossible de charger dans cette langue.',
    reminders: 'Rappel de calendrier pour la prochaine dose',
    appt: 'Rendez-vous de vaccination ici, en pharmacie', apptDate: 'Date', apptTime: 'Heure',
    local: 'Le code QR pointe vers cet ordinateur (localhost) et ne s’ouvre sur aucun téléphone : aucun réseau local n’a été trouvé. Se connecter au Wi-Fi et redémarrer l’application, ou régler VITE_PATIENT_PAGE_URL.',
    lan: 'Le code QR s’ouvre sur tout téléphone connecté au même Wi-Fi que cet ordinateur.' },
  en: { print: 'Print or PDF', close: 'Close',
    loading: 'Loading in the patient’s language', failed: 'Could not load in this language.',
    reminders: 'Calendar reminder for the next dose',
    appt: 'Vaccination appointment here at the pharmacy', apptDate: 'Date', apptTime: 'Time',
    local: 'The QR code points to this computer (localhost) and opens on no phone: no local network was found. Join the Wi-Fi and restart the app, or set VITE_PATIENT_PAGE_URL.',
    lan: 'The QR code opens on any phone on the same Wi-Fi as this computer.' },
};

/**
 * Where the QR code points: the static page shipped with the app (public/p/index.html). In order: VITE_PATIENT_PAGE_URL
 * when a host for the page is set; when the app runs on this computer's loopback address, the copy that the dev or
 * preview server serves on the local network (patient-lan.ts), so a phone in the same Wi-Fi opens it; else this origin.
 */
export function publicPageUrl(
  origin: string = window.location.origin,
  env: { VITE_PATIENT_PAGE_URL?: string; VITE_PATIENT_LAN_URL?: string } = import.meta.env as Record<string, string | undefined>,
): string {
  if (env.VITE_PATIENT_PAGE_URL) return env.VITE_PATIENT_PAGE_URL;
  if (env.VITE_PATIENT_LAN_URL && pointsToLoopback(origin)) return env.VITE_PATIENT_LAN_URL;
  // The file itself, not the folder: a dev server or a single-page host can answer /p/ with the app instead.
  return `${origin}/p/index.html`;
}

/** The QR code points to a private address in the local network: it opens on phones in the same network only. */
export function pointsToLan(url: string): boolean {
  try {
    const [a = -1, b = -1] = new URL(url).hostname.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  } catch {
    return false;
  }
}

/** The QR code points to this machine's loopback address: a phone that scans it cannot open it. */
export function pointsToLoopback(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || /^127\./.test(h);
  } catch {
    return false;
  }
}

/** The calendar QR code of one vaccine's next date as SVG (a camera adds the event; see veventQr). */
export function calendarQr(item: LinkItem & { next: string }, lang: Lang): string {
  const qr = qrcode(0, 'M');
  qr.addData(veventQr(item, lang));
  qr.make();
  return qr.createSvgTag({ cellSize: 3, margin: 2, scalable: true });
}

/** The calendar QR code of the vaccination appointment as SVG. */
export function appointmentQrSvg(a: Appointment, lang: Lang): string {
  const qr = qrcode(0, 'M');
  qr.addData(appointmentQr(a, lang));
  qr.make();
  return qr.createSvgTag({ cellSize: 3, margin: 2, scalable: true });
}

/** Saves a calendar file on this device. */
function saveFile(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves the calendar reminder for one vaccine's next date as an .ics file on this device. */
const saveIcs = (item: LinkItem & { next: string }, lang: Lang) => saveFile(ics(item, lang), `${item.vaccine}-${item.next}.ics`);

/** Statuses of a vaccine the person gets now; with the pharmacy allowed, it is given at the appointment here. */
const NOW = new Set(['due_now', 'booster_due', 'catch_up', 'on_request']);

/** The vaccines of a decision given at a pharmacy appointment: due now (or asked for) and allowed here. */
export function appointmentVaccines(d: Decision): string[] {
  return d.vaccines.filter((v) => NOW.has(v.status) && v.pharmacy.value === 'allowed').map((v) => v.vaccine);
}

/** The appointment the sheet proposes: the next working day after the decision's date, at 09:00; the pharmacist edits it. */
export function proposedAppointment(today: string): { date: string; time: string } {
  const t = new Date(`${today}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  while (t.getUTCDay() === 0 || t.getUTCDay() === 6) t.setUTCDate(t.getUTCDate() + 1);
  return { date: t.toISOString().slice(0, 10), time: '09:00' };
}

interface Props {
  open: boolean;
  decision: Decision;
  facts: Facts;
  vaccines: VaccineId[];
  /** The patient's language: the language the question was asked in. */
  patientLang: Lang;
  /** How the counter shows a decision (a year-only dose named by its year): applied to the sheet's own decision too. */
  shown?: (d: Decision, lang: Lang) => Decision;
  onClose: () => void;
}

/**
 * A one-page sheet to hand over, in the patient's language: per vaccine five lines (recommended and why, here or at the
 * doctor, who pays, the next date, the source), no product names, printable and savable as PDF. Its QR code opens the
 * static patient page; the code's # fragment holds only vaccines, verdicts and the next date, never a personal fact.
 */
export function PatientSheet({ open, decision, facts, vaccines, patientLang, shown, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [lang, setLang] = useState<Lang>(patientLang);
  // The engine's answer in another language than the counter's, keyed by that language and the counter's case.
  const [fetched, setFetched] = useState<{ lang: Lang; base: Decision; decision: Decision | null } | null>(null);

  useEffect(() => setLang(patientLang), [patientLang, open]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // The counter's decision is in the screen's language; the sheet asks the engine again in the patient's language.
  useEffect(() => {
    if (!open || decision.language === lang) return;
    let live = true;
    apiClient
      .post<Decision>('/decide', { language: lang, vaccines: vaccines.length ? vaccines : null, patient: patientBody(facts) })
      .then((d) => live && setFetched({ lang, base: decision, decision: shown ? shown(d, lang) : d }))
      .catch(() => live && setFetched({ lang, base: decision, decision: null }));
    return () => {
      live = false;
    };
  }, [open, lang, decision, facts, vaccines]);

  const mine = fetched?.lang === lang && fetched.base === decision ? fetched : null;
  const d = decision.language === lang ? decision : (mine?.decision ?? null);
  const state = d ? 'idle' : mine ? 'failed' : 'loading';
  const S = SHEET[lang];
  const L = LABELS[lang];

  // the next date: a next_due still ahead, else the date that follows if the vaccine is given today (I2), marked so
  const items: LinkItem[] = (d?.vaccines ?? []).map((v) => ({
    vaccine: v.vaccine,
    recommended: v.recommended.value,
    pharmacy: v.pharmacy.value,
    coverage: v.coverage.today?.value ?? 'needs_info',
    ...sheetNext(v, d?.today),
    // the first dose is the doctor's (here only follow-up doses): the patient's next step is a doctor's appointment
    ...(v.status === 'doctor_needed' && v.pharmacy.value !== 'doctor_needed' ? { doctor: true as const } : {}),
  }));
  const byVaccine = new Map(items.map((x) => [x.vaccine, x]));
  // the vaccination itself: a day and time for the vaccines given here, which the QR code carries to the phone
  const [when, setWhen] = useState<{ date: string; time: string } | null>(null);
  useEffect(() => setWhen(null), [open]); // a new sheet starts from the proposal; a refreshed decision keeps it
  const giveNow = d ? appointmentVaccines(d) : [];
  const slot = when ?? (d ? proposedAppointment(d.today) : null);
  // a day typed before the decision's date is no appointment (the date field's min only limits its picker)
  const appt: Appointment | null =
    d && slot && slot.date >= d.today && giveNow.length && encodeAppointment({ ...slot, vaccines: giveNow })
      ? { ...slot, vaccines: giveNow }
      : null;
  const page = publicPageUrl();
  const link = `${page}?l=${lang}#${[encode(items), encodeAppointment(appt)].filter(Boolean).join('~')}`;
  const qrSvg = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    return qr.createSvgTag({ cellSize: 3, margin: 2, scalable: true });
  }, [link]);

  return (
    <dialog
      ref={ref}
      className="cx-sheet-dialog cx-ps-dialog"
      aria-labelledby="cx-ps-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? (
        <div className="cx-ps">
          <div className="cx-ps-bar">
            <div className="cx-lang" role="group" aria-label="Sprache / Langue / Language">
              {(['de', 'fr', 'en'] as Lang[]).map((l) => (
                <button key={l} type="button" aria-pressed={l === lang} onClick={() => setLang(l)}>
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="cx-btn"
              disabled={!d}
              onClick={() => sheetRef.current && printSheet(sheetRef.current, L.title, lang)}
            >
              {S.print}
            </button>
            <button type="button" className="cx-close" onClick={onClose} aria-label={S.close}>
              <svg viewBox="0 0 18 18" aria-hidden="true">
                <path d="M4 4l10 10M14 4L4 14" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
          </div>

          {state === 'loading' ? <p className="cx-note">{S.loading}</p> : null}
          {state === 'failed' ? <p className="cx-note">{S.failed}</p> : null}

          {d ? (
            <div ref={sheetRef} className="ps" lang={lang}>
              <style>{SHEET_CSS}</style>
              <div className="ps-head">
                <Mark size={34} />
                VaxGuide CH
              </div>
              <h2 id="cx-ps-title" className="ps-title">
                {L.title}
              </h2>
              <p className="ps-lead">{L.lead}</p>
              {appt ? (
                <section className="ps-appt" aria-labelledby="ps-appt-h">
                  <div>
                    <h3 id="ps-appt-h">{L.appt}</h3>
                    <p className="ps-appt-when">{appointmentLine(appt, lang)}</p>
                    <p className="ps-why">
                      {L.apptSummary}: {appt.vaccines.map((v) => L.vaccine[v] ?? v).join(', ')}
                    </p>
                  </div>
                  <span className="ps-cal">
                    <span className="ps-cal-qr" dangerouslySetInnerHTML={{ __html: appointmentQrSvg(appt, lang) }} />
                    <small>{L.calQr}</small>
                  </span>
                </section>
              ) : null}
              {d.vaccines.map((v) => {
                const pay = v.coverage.today?.value ?? 'needs_info';
                const pay27 = v.coverage.from_2027_01_01?.value;
                const cite = v.recommended.citations?.[0];
                return (
                  <article key={v.vaccine} className="ps-vac">
                    <div>
                      <h3 className="ps-name">{L.vaccine[v.vaccine] ?? v.label}</h3>
                      <p className={`ps-verdict ${tone(v.recommended.value)}`}>
                        {L.rec[v.recommended.value] ?? v.recommended.value}
                      </p>
                      <p className="ps-why">{L.about[aboutKey(v.recommended.value, v.status) ?? ''] ?? unbrand(v.recommended.reason)}</p>
                    </div>
                    <dl className="ps-facts">
                      <div>
                        <dt>{L.where}</dt>
                        <dd className={tone(v.pharmacy.value)}>{L.pha[v.pharmacy.value] ?? v.pharmacy.value}</dd>
                      </div>
                      <div>
                        <dt>{L.pays}</dt>
                        <dd className={tone(pay)}>
                          {L.pay[pay] ?? pay}
                          {pay27 && pay27 !== pay && pay27 !== 'needs_info' ? (
                            <small>
                              {L.from2027}: {L.pay[pay27] ?? pay27}
                            </small>
                          ) : null}
                        </dd>
                      </div>
                      <div>
                        <dt>{L.next}</dt>
                        {(() => {
                          const item = byVaccine.get(v.vaccine)!;
                          const n = nextLine(item, lang);
                          return (
                            <dd>
                              {n.date}
                              {n.note ? <small className="ps-iftoday">{n.note}</small> : null}
                              {item.next ? (
                                <span className="ps-cal">
                                  <span className="ps-cal-qr" dangerouslySetInnerHTML={{ __html: calendarQr(item as LinkItem & { next: string }, lang) }} />
                                  <small>{L.calQr}</small>
                                </span>
                              ) : null}
                            </dd>
                          );
                        })()}
                      </div>
                    </dl>
                    <p className="ps-src">
                      {sourceLine(cite ?? null, lang)}
                    </p>
                  </article>
                );
              })}
              <div className="ps-stub">
                <span className="ps-qr" data-link={link} dangerouslySetInnerHTML={{ __html: qrSvg }} />
                <div>
                  <strong>{L.stub}</strong>
                  <p className="ps-why">{L.scan}</p>
                </div>
              </div>
              <p className="ps-foot">
                <span>{d.disclaimer ? unbrand(d.disclaimer) : ''}</span>
                <span>{longDate(d.today, lang)}</span>
              </p>
            </div>
          ) : null}
          {d && giveNow.length ? (
            <div className="cx-ps-ics cx-ps-appt" role="group" aria-label={S.appt}>
              <p className="cx-ps-ics-h">{S.appt}</p>
              <label>
                {S.apptDate}
                <input
                  type="date"
                  value={slot?.date ?? ''}
                  min={d.today}
                  onChange={(e) => setWhen({ date: e.target.value, time: slot?.time ?? '09:00' })}
                />
              </label>
              <label>
                {S.apptTime}
                <input
                  type="time"
                  step={300}
                  value={slot?.time ?? ''}
                  onChange={(e) => setWhen({ date: slot?.date ?? '', time: e.target.value })}
                />
              </label>
              {appt ? (
                <button
                  type="button"
                  className="cx-btn"
                  onClick={() => saveFile(appointmentIcs(appt, lang), `appointment-${appt.date}.ics`)}
                >
                  {L.apptIcs}
                </button>
              ) : null}
            </div>
          ) : null}
          {d && items.some((x) => x.next) ? (
            <div className="cx-ps-ics" role="group" aria-label={S.reminders}>
              <p className="cx-ps-ics-h">{S.reminders}</p>
              {items
                .filter((x): x is LinkItem & { next: string } => !!x.next)
                .map((x) => (
                  <button key={x.vaccine} type="button" className="cx-btn" onClick={() => saveIcs(x, lang)}>
                    {L.calendar}: {L.vaccine[x.vaccine] ?? x.vaccine}, {longDate(x.next, lang)}
                    {x.ifToday ? ` (${L.ifToday})` : ''}
                  </button>
                ))}
            </div>
          ) : null}
          {d && pointsToLoopback(page) ? <p className="cx-note cx-ps-local">{S.local}</p> : null}
          {d && pointsToLan(page) ? <p className="cx-note cx-ps-local">{S.lan}</p> : null}
        </div>
      ) : null}
    </dialog>
  );
}
