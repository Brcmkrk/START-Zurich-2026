// VaxGuide CH counter screen prototype. Talks to the real engine (/api/meta, /api/decide, /api/ask).
// Nothing about the patient is stored; only the UI language survives a reload.

// ?api= may point only at an engine on this machine: patient facts never leave the laptop
const API = (() => {
  const v = new URLSearchParams(location.search).get("api");
  try {
    if (v && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(v).hostname)) return v.replace(/\/+$/, "");
  } catch {}
  return "http://127.0.0.1:8000";
})();
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// fill a box with nodes; empty slots (null, false) are skipped, since replaceChildren would print them as text
const fill = (box, ...kids) => box.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
};

/* ---------------- UI strings (DE, FR, EN) ---------------- */
const UI = {
  language: ["Sprache", "Langue", "Language"],
  caseDate: ["Stichtag", "Date du cas", "Case date"],
  new: ["Neue Beratung", "Nouveau conseil", "New consultation"],
  facts: ["Angaben zur Person", "Données de la personne", "Facts about the person"],
  boardL: ["Entscheid", "Décision", "Decision"],
  askLabel: ["Was fragt die Person an der Theke?", "Que demande la personne au comptoir ?", "What is the person at the counter asking?"],
  askGo: ["Lesen", "Lire", "Read"],
  askHint: ["Deutsch, Französisch oder Englisch. Die Angaben unten lassen sich auch direkt setzen.", "Allemand, français ou anglais. Les données ci-dessous peuvent aussi être saisies directement.", "German, French or English. The facts below can also be set directly."],
  editQ: ["Frage ändern", "Modifier la question", "Edit question"],
  evidenceH: ["Beleg", "Justification", "Evidence"],
  close: ["Schliessen", "Fermer", "Close"],
  done: ["Fertig", "Terminé", "Done"],
  footer: ["Allgemeine Information aus offiziellen Quellen. Die Apothekerin oder der Apotheker entscheidet. Nichts zur Person wird gespeichert, nur die gewählte Sprache.",
    "Information générale tirée de sources officielles. Le pharmacien ou la pharmacienne décide. Rien sur la personne n'est enregistré, seulement la langue choisie.",
    "General information from official sources. The pharmacist decides. Nothing about the person is stored, only the chosen language."],
  layerRec: ["Impfempfehlung", "Recommandation", "Recommendation"], layerRecD: ["Impfplan 2026", "Plan de vaccination 2026", "Vaccination plan 2026"],
  layerPh: ["Apotheke", "Pharmacie", "Pharmacy"],
  layerPhD: ["kantonales Recht", "droit cantonal", "cantonal law"],
  layerToday: ["OKP heute", "AOS aujourd'hui", "OKP today"],
  layer27: ["OKP ab", "AOS dès le", "OKP from"],
  status: ["Status", "Statut", "Status"],
  next: ["Nächster Termin", "Prochaine date", "Next date"],
  showCalc: ["Berechnung anzeigen", "Afficher le calcul", "Show calculation"],
  age: ["Alter", "Âge", "Age"], years: ["Jahre", "ans", "years"], born: ["geb.", "né·e le", "born"],
  canton: ["Kanton", "Canton", "Canton"],
  vaccines: ["Impfungen", "Vaccins", "Vaccines"], allVaccines: ["alle 8", "les 8", "all 8"],
  pregnant: ["Schwanger", "Enceinte", "Pregnant"],
  pregnancy_week: ["Schwangerschaftswoche", "Semaine de grossesse", "Week of pregnancy"],
  due_date: ["Geburtstermin", "Terme prévu", "Due date"],
  heart_failure_covid_criterion: ["Herzinsuffizienz", "Insuffisance cardiaque", "Heart failure"],
  immunodeficiency: ["Immunschwäche", "Immunodéficience", "Immunodeficiency"],
  conditions: ["Erkrankungen", "Maladies chroniques", "Conditions"],
  nursing_home_resident: ["Pflegeheim", "EMS", "Nursing home"],
  vaccination_record_available: ["Impfausweis", "Carnet de vaccination", "Vaccination record"],
  contact_with_risk_persons: ["Kontakt mit Risikopersonen", "Contact avec personnes à risque", "Contact with risk persons"],
  stays_in_tbe_area: ["FSME-Gebiet", "Zone FSME", "TBE area"],
  injury: ["Verletzung", "Blessure", "Injury"],
  dt_basic_complete: ["Tetanus-Grundimmunisierung", "Primovaccination tétanos", "Tetanus basic series"],
  history: ["Frühere Dosen", "Doses antérieures", "Earlier doses"],
  doses: ["Dosen", "doses", "doses"],
  dose: ["Dosis", "dose", "dose"],
  birth_date: ["Geburtsdatum", "Date de naissance", "Birth date"],
  doseDate: ["Datum der Dosis", "Date de la dose", "Dose date"],
  addDose: ["Dosis hinzufügen", "Ajouter une dose", "Add dose"],
  remove: ["Entfernen", "Retirer", "Remove"],
  moreFacts: ["Weitere Angabe", "Autre donnée", "Another fact"],
  unknownL: ["offen", "inconnu", "unknown"],
  yes: ["Ja", "Oui", "Yes"], no: ["Nein", "Non", "No"], none: ["Keine", "Aucune", "None"],
  imm_moderate: ["Ja", "Oui", "Yes"], imm_severe: ["Ja, schwer", "Oui, sévère", "Yes, severe"],
  inj_none: ["Keine", "Aucune", "None"], inj_clean: ["Klein, sauber", "Petite, propre", "Minor, clean"], inj_other: ["Andere Wunde", "Autre plaie", "Other wound"],
  apply: ["Übernehmen", "Valider", "Apply"],
  noneOfThese: ["Keine davon", "Aucune de ces maladies", "None of these"],
  changed: ["{n} Urteile geändert", "{n} verdicts modifiés", "{n} verdicts changed"],
  changed1: ["1 Urteil geändert", "1 verdict modifié", "1 verdict changed"],
  changed0: ["Kein Urteil geändert", "Aucun verdict modifié", "No verdict changed"],
  change: ["Ändern", "Modifier", "Change"],
  before: ["Vorher", "Avant", "Before"],
  sourceFor: ["Beleg", "Source", "Source"],
  readyH: ["Keine Angabe fehlt", "Aucune donnée ne manque", "No fact is missing"],
  readyP: ["Jedes Urteil nennt seine Quelle. Ein Klick auf die Quelle zeigt die Stelle, auf der es beruht.", "Chaque verdict cite sa source. Un clic sur la source affiche le passage sur lequel il repose.", "Every verdict names its source. Click a source to see the passage it rests on."],
  whatChanged: ["Was sich geändert hat, mit Belegen", "Ce qui a changé, avec les sources", "What changed, with sources"],
  backToQ: ["← Offene Frage", "← Question ouverte", "← Open question"],
  back: ["← Zurück", "← Retour", "← Back"],
  ruleConflict: ["Regelkonflikt", "Conflit de règles", "Rule conflict"],
  lex_superior: ["höherrangiges Recht geht vor", "la norme supérieure prime", "the higher-ranking law prevails"],
  lex_specialis: ["die speziellere Regel geht vor", "la règle spéciale prime", "the more specific rule prevails"],
  lex_posterior: ["die neuere Regel geht vor", "la règle plus récente prime", "the newer rule prevails"],
  wins: ["gilt vor", "prévaut sur", "applies over"],
  sources: ["Quellen", "Sources", "Sources"],
  calc: ["Berechnung", "Calcul", "Calculation"],
  page: ["S.", "p.", "p."],
  original: ["Original öffnen", "Ouvrir l'original", "Open original"],
  emptyH: ["Neue Beratung", "Nouveau conseil", "New consultation"],
  emptyP: ["Pro Impfung erscheinen vier Urteile: Empfehlung, Apotheke im Kanton, Kasse heute und Kasse ab 1. Januar 2027. Fehlt eine Angabe, stellt die Ansicht genau eine Frage und zeigt vorher, was die Antwort ändert.",
    "Chaque vaccin reçoit quatre verdicts : recommandation, pharmacie dans le canton, remboursement aujourd'hui et dès le 1er janvier 2027. S'il manque une donnée, l'écran pose une seule question et montre d'avance ce que la réponse change.",
    "Each vaccine gets four verdicts: recommendation, pharmacy in this canton, insurance today and from 1 January 2027. If a fact is missing, the screen asks exactly one question and shows beforehand what the answer changes."],
  examples: ["Beispiele", "Exemples", "Examples"],
  apiDown: ["Die Entscheidungslogik ist nicht erreichbar", "Le moteur de décision est injoignable", "The decision engine is not reachable"],
  apiDownP: ["Sie läuft lokal unter {api}. Starten und erneut versuchen:", "Il tourne en local sur {api}. Le démarrer puis réessayer :", "It runs locally at {api}. Start it, then retry:"],
  retry: ["Erneut versuchen", "Réessayer", "Retry"],
  inputErr: ["Eingabe nicht angenommen", "Saisie refusée", "Input not accepted"],
  needCanton: ["In welchem Kanton wird geimpft?", "Dans quel canton la vaccination a-t-elle lieu ?", "In which canton is the vaccination given?"],
  needAge: ["Wie alt ist die Person?", "Quel âge a la personne ?", "How old is the person?"],
  sameVisit: ["Am gleichen Termin", "Même visite", "Same visit"],
  choose: ["Bitte wählen", "Choisir", "Choose"],
  readNothing: ["In der Frage wurde keine Angabe erkannt.", "Aucune donnée reconnue dans la question.", "No facts recognised in the question."],
  ageRange: ["Alter in ganzen Jahren, 0 bis 120", "Âge en années entières, 0 à 120", "Age in whole years, 0 to 120"],
  yearOnly: ["nur Jahr bekannt", "année seulement", "year only"],
  openQ: ["Offene Frage", "Question ouverte", "Open question"],
  answerCol: ["Antwort", "Réponse", "Answer"],
  changesCol: ["ändert", "change", "changes"],
  previewHint: ["Zeigen Sie auf eine Antwort: Die Tabelle zeigt vorab, was sie ändert.", "Survolez une réponse : le tableau montre d'avance ce qu'elle change.", "Point at an answer: the table shows beforehand what it changes."],
  editVaccines: ["Impfungen ändern", "Modifier les vaccins", "Change vaccines"],
  editFact: ["{k} ändern", "Modifier : {k}", "Change {k}"],
  added: ["{n} neue Urteile", "{n} nouveaux verdicts", "{n} new verdicts"],
  quoteIn_de: ["", "texte original en allemand", "original text in German"],
  quoteIn_en: ["Originaltext Englisch", "texte original en anglais", ""],
  findCond: ["Erkrankung suchen", "Chercher une maladie", "Find a condition"],
};
const LI = { de: 0, fr: 1, en: 2 };
let lang = localStorage.getItem("vax-lang") || "de";
if (!(lang in LI)) lang = "de";
const t = (k, p) => {
  let s = UI[k] ? UI[k][LI[lang]] : k;
  if (p) for (const [a, b] of Object.entries(p)) s = s.replaceAll(`{${a}}`, b);
  return s;
};

/* ---------------- verdict vocabulary ---------------- */
// state: pos (yes in this row), stop (doctor needed), cond (yes under a condition), ask, later, no
const VAL = {
  recommended:          ["pos",   ["Empfohlen", "Recommandé", "Recommended"]],
  optional_on_request:  ["later", ["Auf Wunsch", "Sur demande", "On request"]],
  due_later:            ["later", ["Später fällig", "Plus tard", "Due later"]],
  not_recommended:      ["no",    ["Nicht empfohlen", "Non recommandé", "Not recommended"]],
  needs_info:           ["ask",   ["Angabe fehlt", "Donnée manquante", "Fact missing"]],
  allowed:              ["pos",   ["Hier möglich", "Possible ici", "Can be given here"]],
  doctor_needed:        ["stop",  ["Arzt nötig", "Médecin requis", "Doctor needed"]],
  followup_doses_only:  ["cond",  ["Nur Folgedosen", "Doses suivantes seulement", "Follow-up doses only"]],
  covered_pharmacy:     ["pos",   ["Gedeckt, auch in der Apotheke", "Remboursé, aussi en pharmacie", "Covered, also at the pharmacy"]],
  covered_with_medical_order: ["cond", ["Mit ärztlicher Anordnung", "Sur ordonnance médicale", "With a medical order"]],
  not_covered:          ["no",    ["Nicht gedeckt", "Non remboursé", "Not covered"]],
};
const STATUS = {
  due_now: ["pos", ["Jetzt fällig", "À faire maintenant", "Due now"]],
  booster_due: ["pos", ["Auffrischung fällig", "Rappel dû", "Booster due"]],
  catch_up: ["pos", ["Nachholen", "Rattrapage", "Catch-up"]],
  up_to_date: ["pos", ["Aktuell", "À jour", "Up to date"]],
  due_later: ["later", ["Später", "Plus tard", "Later"]],
  not_recommended: ["no", ["Nicht empfohlen", "Non recommandé", "Not recommended"]],
  info_missing: ["ask", ["Angabe fehlt", "Donnée manquante", "Fact missing"]],
  doctor_needed: ["stop", ["Arzt nötig", "Médecin requis", "Doctor needed"]],
  on_request: ["later", ["Auf Wunsch", "Sur demande", "On request"]],
};
const vLabel = (v) => (VAL[v] ? VAL[v][1][LI[lang]] : v);
const vState = (v) => (VAL[v] ? VAL[v][0] : "no");
const GLYPH = {
  pos: '<path d="M3.5 9.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="square"/>',
  stop: '<path d="M3 9h10M9.5 4.5L14 9l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="square"/>',
  cond: '<path d="M4.5 2.5h6l3 3v10h-9z M10.5 2.5v3h3" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  ask: '<path d="M6.2 6.6a2.9 2.9 0 1 1 4 2.7c-.9.4-1.2 1-1.2 1.9v.6" fill="none" stroke="currentColor" stroke-width="2.1"/><rect x="8" y="13.2" width="2.1" height="2.1" fill="currentColor"/>',
  later: '<circle cx="9" cy="9" r="5.6" fill="none" stroke="currentColor" stroke-width="2"/>',
  no: '<path d="M3.5 9h11" stroke="currentColor" stroke-width="2.3"/>',
};
const glyph = (state) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 18 18"); s.setAttribute("class", "g"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = GLYPH[state] || GLYPH.no;
  return s;
};
const LAYERS = [
  { key: "recommended", get: (v) => v.recommended, name: () => t("layerRec"), sub: () => t("layerRecD") },
  { key: "pharmacy", get: (v) => v.pharmacy, name: () => (S.facts.canton ? `${t("layerPh")} · ${S.facts.canton}` : t("layerPh")), sub: () => t("layerPhD") },
  { key: "coverage.today", get: (v) => v.coverage.today, name: () => t("layerToday"), sub: () => fmtDate(meta?.today || "2026-12-05") },
  { key: "coverage.from_2027_01_01", get: (v) => v.coverage.from_2027_01_01, name: () => t("layer27"), sub: () => fmtDate("2027-01-01"), reform: true },
];
const layerOf = (key) => LAYERS.find((l) => l.key === key);
// outside the table the 2027 row needs its date: "OKP ab" alone reads cut off
const layerFull = (l) => (l.reform ? `${l.name()} ${l.sub()}` : l.name());

/* citations: a short inline label, and the passage that decides */
const DOC_SHORT = {
  D01: ["Impfplan", "Plan de vaccination", "Vaccination plan"],
  D02: ["KLV-Referenz", "Référence OPAS", "KLV reference"],
  D03: ["KLV-Kommentar", "Commentaire OPAS", "KLV commentary"],
  D04: ["pharmaSuisse", "pharmaSuisse", "pharmaSuisse"],
  D05: ["RSV-Empfehlung", "Recommandation VRS", "RSV recommendation"],
};
function citeGroups(cites) {
  const groups = new Map();
  for (const c of cites || []) {
    let key, label;
    if (c.doc_id === "T01") {
      const m = /\(([^()]*§[^()]*)\)/.exec(c.section || "");
      key = label = m ? m[1] : `${t("canton")} ${S.facts.canton || ""}`.trim();
    } else {
      key = c.doc_id;
      label = DOC_SHORT[c.doc_id]?.[LI[lang]] || c.doc_id;
    }
    const g = groups.get(key) || { label, pages: new Set(), cites: [] };
    if (c.page != null) g.pages.add(c.page);
    g.cites.push(c);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => {
    const p = [...g.pages].sort((a, b) => a - b);
    const pages = !p.length ? "" : p.length > 1 && p[p.length - 1] - p[0] === p.length - 1 ? `${p[0]}–${p[p.length - 1]}` : p.join(", ");
    return { ...g, text: pages ? `${g.label} · ${t("page")} ${pages}` : g.label };
  });
}
const TERMS = {
  immunodeficiency: /\bimmun\p{L}*|immunodéfici\p{L}*|immunosupp\p{L}*/giu,
  pregnant: /schwanger\p{L}*|pregnan\p{L}*|enceinte\p{L}*|grossesse\p{L}*|entbunden\p{L}*|accouch\p{L}*/giu,
  conditions: /chronisch\p{L}*|chroni\p{L}*|krankheit\p{L}*|maladie\p{L}*|disease\p{L}*|risikofaktor\p{L}*|risk factor\p{L}*|herz\p{L}*|lunge\p{L}*|niere\p{L}*|diabet\p{L}*|cardiaque|pulmon\p{L}*/giu,
  age: /\b(?:ab|from|dès|≥)\s*\d{2}\b(?:\s*(?:jahr\p{L}*|ans|years?))?|\b\d{2}\s*(?:jahr\p{L}*|ans|years?)\b|\b\d{2}-?jährig\p{L}*/giu,
  nursing_home_resident: /pflegeheim\p{L}*|\bEMS\b|nursing home\p{L}*|langzeit\p{L}*/giu,
  vaccination_record_available: /impfausweis\p{L}*|carnet\p{L}*|vaccination record\p{L}*/giu,
  contact_with_risk_persons: /kontakt\p{L}*|contact\p{L}*|säugling\p{L}*|nourrisson\p{L}*|infant\p{L}*/giu,
  stays_in_tbe_area: /fsme\p{L}*|risikogebiet\p{L}*|tessin|ticino/giu,
  injury: /wunde\p{L}*|verletz\p{L}*|plaie\p{L}*|blessure\p{L}*|wound\p{L}*|injur\p{L}*/giu,
  dt_basic_complete: /grundimmunisierung|primovaccination|basic series/giu,
};
TERMS.age_years = TERMS.birth_date = TERMS.age;
TERMS.pregnancy_week = TERMS.pregnant;
function termsFor(fields) {
  const res = fields.map((f) => (f === "canton" && S.facts.canton ? new RegExp(`\\b${S.facts.canton}\\b`, "g") : TERMS[f])).filter(Boolean);
  return res;
}
function highlight(text, regs) {
  const hits = [];
  for (const re of regs) { re.lastIndex = 0; for (const m of text.matchAll(re)) if (m[0].trim()) hits.push([m.index, m.index + m[0].length]); }
  hits.sort((a, b) => a[0] - b[0]);
  const out = []; let at = 0;
  for (const [s, e] of hits) { if (s < at) continue; out.push(text.slice(at, s), el("mark", { text: text.slice(s, e) })); at = e; }
  out.push(text.slice(at));
  return { nodes: out, n: hits.length };
}
const decisive = (cites, regs) => [...(cites || [])].map((c, i) => ({ c, i, n: highlight(c.quote || "", regs).n })).sort((a, b) => b.n - a.n || a.i - b.i);

/* ---------------- state ---------------- */
const blank = () => ({
  facts: { canton: null, age_years: null, birth_date: null, pregnant: null, pregnancy_week: null, due_date: null, immunodeficiency: null,
    conditions: null, nursing_home_resident: null, vaccination_record_available: null, contact_with_risk_persons: null,
    stays_in_tbe_area: null, injury: null, dt_basic_complete: null, heart_failure_covid_criterion: null, history: [] },
  vaccines: [],
  evidence: {},
  askText: "",
  editingQ: false,
  yearOnly: [],
  missing: [],
  decision: null,
  changedKeys: new Map(),
  lastChange: null,
  focusVx: null,
  selected: null,     // {vaccine, layer} or {vaccine, calc: true}
  editing: null,      // fact being edited in the strip
  previews: null,
  error: null,
});
let S = blank();
let meta = null;
let seq = 0;
let pendingChange = null; // a change whose refresh has not landed yet; a newer refresh carries it instead of dropping it

/* ---------------- API ---------------- */
async function api(path, body) {
  let r;
  try {
    r = await fetch(API + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  } catch (cause) { const e = new Error(String(cause)); e.code = "network"; throw e; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error?.message || r.statusText); e.code = j.error?.code; e.field = j.error?.field; e.status = r.status; throw e; }
  return j;
}
const patientBody = (f = S.facts) => {
  const p = {};
  for (const [k, v] of Object.entries(f)) if (v !== null && v !== "" && !(k === "history" && !v.length)) p[k] = v;
  return p;
};
const decideBody = (facts = S.facts) => ({ language: lang, vaccines: S.vaccines.length ? S.vaccines : undefined, patient: patientBody(facts) });
const ready = (f = S.facts) => !!f.canton && (f.age_years != null || !!f.birth_date);
const isYearOnly = (i, date) => S.yearOnly.some(([j, y]) => j === i && date === `${y}-01-01`); // a dose the question gave only a year for
const hasYearOnlyDates = (f) => f.history.some((d, i) => isYearOnly(i, d.date));
async function fetchDecision(facts = S.facts) {
  if (S.askText && S.yearOnly.length && hasYearOnlyDates(facts)) {
    const o = await api("/api/ask", { question: S.askText, language: lang, vaccines: S.vaccines, patient: patientBody(facts) });
    return o.decision;
  }
  return api("/api/decide", decideBody(facts));
}
const sig = (d) => {
  const m = new Map();
  if (!d) return m;
  for (const v of d.vaccines) for (const l of LAYERS) m.set(`${v.vaccine}.${l.key}`, l.get(v).value);
  return m;
};
const diff = (a, b) => { const sb = sig(b), out = new Map(); for (const [k, v] of sig(a)) { const w = sb.get(k); if (w !== undefined && w !== v) out.set(k, v); } return out; };

/* ---------------- flows ---------------- */
async function refresh({ change = null, langOnly = false } = {}) {
  const my = ++seq;
  if (!change && pendingChange) { change = relabel(pendingChange); langOnly = false; }
  pendingChange = change;
  S.error = null;
  if (!ready()) { pendingChange = null; S.decision = null; S.previews = null; render(); return; }
  setBusy(true);
  try {
    const prev = S.decision;
    const d = await fetchDecision();
    if (my !== seq) return;
    pendingChange = null;
    S.decision = d;
    S.previews = null;
    if (langOnly) {
      if (diff(prev, d).size) console.warn("values changed on a language switch");
    } else if (change) {
      S.changedKeys = prev ? diff(prev, d) : new Map();
      const before = sig(prev);
      const added = [...sig(d).keys()].filter((k) => !before.has(k)).length; // with no table before, every verdict is new
      S.lastChange = { ...change, n: S.changedKeys.size, added };
      S.viewReceipt = false;
      S.focusVx = focusVaccine();
      S.selected = null;
    } else {
      S.changedKeys = new Map();
    }
    if (S.selected && !S.decision.vaccines.some((v) => v.vaccine === S.selected.vaccine)) S.selected = null;
    if (change) {
      // the one moment worth animating: the board morphs to the new verdicts, then focus and a short status follow
      await morph(render);
      announce(`${changedN(S.lastChange.n, S.lastChange.added)}.${d.question ? ` ${t("openQ")}: ${d.question.text}` : ""}`);
      if (S.focusPanel) { S.focusPanel = false; $("#panel-h")?.focus({ preventScroll: true }); }
    } else render();
    loadPreviews(my);
  } catch (e) {
    if (my !== seq) return;
    pendingChange = null;
    console.error(e); S.error = e; S.decision = null; render();
  } finally { if (my === seq) setBusy(false); }
}
function focusVaccine() {
  const count = new Map();
  for (const k of S.changedKeys.keys()) { const v = k.split(".")[0]; count.set(v, (count.get(v) || 0) + 1); }
  let best = null;
  for (const v of S.decision?.vaccines || []) if (count.get(v.vaccine) && (!best || count.get(v.vaccine) > count.get(best))) best = v.vaccine;
  return best;
}

// a question about one dose (history[i].date, history[i].confirmed) is answered into the history list, which is what
// the engine accepts as a fact; "no" to an unconfirmed booklet entry removes the entry
const DOSE_Q = /^history\[(\d+)\]\.(confirmed|date)$/;
function answerAs(field, value) {
  const m = DOSE_Q.exec(field);
  if (!m) return [field, value];
  const i = Number(m[1]), h = S.facts.history;
  return ["history", m[2] === "confirmed" && value === false ? h.filter((_, j) => j !== i) : h.map((x, j) => (j === i ? { ...x, [m[2]]: value } : x))];
}

async function loadPreviews(my) {
  const q = S.decision?.question;
  S.previews = null;
  if (!q || !q.options?.length) { renderPanel(); return; }
  const f = q.field;
  const tries = q.options.map((o) => { const [k, v] = answerAs(f, f === "conditions" ? [o.value] : o.value); return { ...S.facts, [k]: v }; });
  if (f === "conditions") tries.push({ ...S.facts, conditions: [] });
  try {
    const outs = await Promise.all(tries.map((x) => api("/api/decide", decideBody(x))));
    if (my !== seq) return;
    S.previews = outs.map((d) => ({ decision: d, changes: diff(S.decision, d) }));
  } catch { S.previews = null; }
  renderPanel();
}

async function readQuestion(text, { fromForm = false } = {}) {
  text = text.trim();
  if (!text) return;
  const my = ++seq;
  pendingChange = null;
  setBusy(true);
  try {
    const o = await api("/api/ask", { question: text });
    if (my !== seq) return;
    const qlang = o.language in LI ? o.language : lang;
    S = blank();
    S.askText = text;
    S.evidence = o.read.evidence || {};
    S.yearOnly = o.read.year_only || [];
    S.missing = o.missing || [];
    Object.assign(S.facts, o.read.patient || {});
    S.facts.history = (o.read.patient?.history || []).map((h) => ({ ...h }));
    S.vaccines = o.read.vaccines?.length ? [...o.read.vaccines] : [];
    if (qlang !== lang) setLang(qlang, false);
    S.decision = o.decision;
    render(); // no transition here: empty page to full case is a layout change, and a cross-fade of two layouts reads as noise
    // the form is hidden once a case is read, so focus moves to the case line instead of being lost
    if (fromForm) $("#case-h").focus({ preventScroll: true });
    announce(`${$("#case-h").textContent}.${o.decision?.question ? ` ${t("openQ")}: ${o.decision.question.text}` : ""}`);
    loadPreviews(my);
  } catch (e) {
    if (my !== seq) return;
    console.error(e); S.error = e; render();
  } finally { if (my === seq) setBusy(false); }
}

function setFact(field, value, { label = null } = {}) {
  const before = field === "vaccines" ? S.vaccines : S.facts[field];
  if (JSON.stringify(before) === JSON.stringify(value)) return false;
  const from = factValue(field, before);
  if (field === "vaccines") S.vaccines = value;
  else S.facts[field] = value;
  if (field === "age_years" && value != null) S.facts.birth_date = null;
  delete S.evidence[field];
  if (field === "age_years" || field === "birth_date") delete S.evidence.age_years;
  S.missing = S.missing.filter((m) => !(m === field || (m === "age" && (field === "age_years" || field === "birth_date"))));
  if (S.editing === "_more" && shownFacts().includes(field)) S.editing = field;
  refresh({ change: { field, from, fromRaw: structuredClone(before ?? null), to: field === "history" && label ? label : factValue(field, value) } });
  return true;
}

// a change's words were in the old language: say them again in the current one (to: null reads the current value)
const relabel = (c) => ({ ...c, from: "fromRaw" in c ? factValue(c.field, c.fromRaw) ?? t("unknownL") : null, to: null });

function setLang(l, re = true) {
  if (!(l in LI) || l === lang) return;
  lang = l;
  localStorage.setItem("vax-lang", l);
  document.documentElement.lang = l;
  if (S.lastChange) S.lastChange = relabel(S.lastChange);
  if (re && (S.decision || ready())) refresh({ langOnly: true });
  else render();
}

function reset() {
  seq++;
  pendingChange = null;
  dropQuestionFromUrl();
  S = blank();
  $("#ask-input").value = "";
  render();
  $("#ask-input").focus();
}

/* ---------------- formatting ---------------- */
const fmtDate = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
};
const cantonName = (code) => meta?.cantons.find((c) => c.code === code)?.name || code;
const vaxLabel = (id) => meta?.vaccines.find((v) => v.id === id)?.label[lang] || id;
const vaxShort = (id) => splitLabel(vaxLabel(id))[0];
const condLabel = (code) => meta?.conditions.find((c) => c.code === code)?.label[lang] || code;
function splitLabel(label) {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(label);
  if (m) return [m[1], m[2].charAt(0).toUpperCase() + m[2].slice(1)];
  const m2 = /^(.*?)\(-?([^()]*)\)\s*(.*)$/.exec(label); // "Diphtherie-Tetanus(-Pertussis) Auffrischung"
  if (m2) return [`${m2[1].replace(/-$/, "")}${m2[3] ? ` ${m2[3]}` : ""}`.trim(), `+ ${m2[2]}`];
  return [label, ""];
}
function factValue(field, v) {
  if (field === "vaccines") return !v?.length ? t("allVaccines") : v.length > 3 ? `${v.slice(0, 2).map(vaxShort).join(", ")} +${v.length - 2}` : v.map(vaxShort).join(", ");
  if (field === "age") {
    if (S.facts.birth_date) return `${S.facts.age_years ?? ""} ${t("born")} ${fmtDate(S.facts.birth_date)}`.trim();
    return S.facts.age_years != null ? `${S.facts.age_years} ${t("years")}` : null;
  }
  if (v === null || v === undefined) return null;
  if (v === true) return t("yes");
  if (v === false) return t("no");
  if (field === "immunodeficiency") return v === "none" ? t("no") : t(`imm_${v}`);
  if (field === "injury") return t({ none: "inj_none", clean_minor: "inj_clean", other_wound: "inj_other" }[v]);
  if (field === "conditions") return v.length ? v.map(condLabel).join(", ") : t("none");
  if (field === "canton") return `${v} · ${cantonName(v)}`;
  if (field === "birth_date" || field === "due_date") return fmtDate(v);
  if (field === "history") return v.length ? `${v.length} ${t(v.length === 1 ? "dose" : "doses")}` : t("none");
  if (field === "age_years") return `${v} ${t("years")}`;
  return String(v);
}

/* ---------------- motion and announcements ---------------- */
// View Transitions are Baseline newly available (Oct 2025): feature-detect, and skip them under reduced motion.
const calmMotion = matchMedia("(prefers-reduced-motion: reduce)");
function morph(update) {
  if (!document.startViewTransition || calmMotion.matches) { update(); return Promise.resolve(); }
  const tr = document.startViewTransition(update);
  tr.ready.catch(() => {});
  return tr.updateCallbackDone.catch(() => {});
}
// one polite status line for the whole page, instead of a live region around the panel
function announce(text) {
  const s = $("#status");
  s.textContent = "";
  setTimeout(() => { s.textContent = text; }, 60);
}

/* ---------------- render ---------------- */
function render() {
  paintStatic();
  document.body.classList.toggle("has-case", !!(S.askText || S.decision));
  document.body.classList.toggle("editing-q", !!S.editingQ);
  renderCase();
  renderFacts();
  renderEditor();
  renderBoard();
  renderIntro();
  requestAnimationFrame(drawBracket);
}
function paintStatic() {
  for (const n of $$("[data-t]")) n.textContent = t(n.dataset.t);
  for (const n of $$("[data-t-label]")) n.setAttribute("aria-label", t(n.dataset.tLabel));
  for (const b of $$(".lang button")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  if (meta) $("#today").textContent = fmtDate(meta.today);
}

/* age and canton live in the case line itself, so each fact is named once; clicking one opens its editor */
const editBtn = (k, text, unknown) => el("button", { type: "button", class: `case-part${unknown ? " unknown" : ""}${S.editing === k ? " on" : ""}${
  (k === "age" && (S.decision?.question?.field === "birth_date" || S.missing.includes("age"))) || (k === "canton" && S.missing.includes("canton")) ? " asked" : ""}`,
  "data-edit": k, "aria-expanded": String(S.editing === k), "aria-label": t("editFact", { k: t(k) }) + `: ${text}`,
  onclick: () => toggleEditor(k), onmouseenter: () => linkHL(k, true), onmouseleave: () => linkHL(k, false) }, text);
function toggleEditor(k) {
  S.editing = S.editing === k ? null : k;
  renderCase(); renderFacts(); renderEditor();
  // the buttons were rebuilt: put focus in the opened editor, or back on the fact that was closed
  if (S.editing) $("#editor").querySelector("input, select, button")?.focus({ preventScroll: true });
  else ($(`[data-fact="${CSS.escape(k)}"]`) || $(`[data-edit="${CSS.escape(k)}"]`))?.focus({ preventScroll: true });
}
function linkHL(k, on) {
  const fields = k === "age" ? ["age_years", "birth_date"] : [k];
  for (const m of $$("#read mark")) if (fields.includes(m.dataset.field)) m.classList.toggle("hl", on);
}
function renderCase() {
  const h = $("#case-h"), p = $("#read");
  const f = S.facts;
  if (S.askText || S.decision || ready()) {
    const age = factValue("age");
    const kt = f.canton ? `${t("canton")} ${cantonName(f.canton)}` : `${t("canton")} ?`;
    h.replaceChildren(editBtn("age", age || `${t("age")} ?`, !age), el("span", { class: "sep", "aria-hidden": "true", text: "·" }), editBtn("canton", kt, !f.canton));
  } else h.textContent = t("emptyH");
  if (!S.askText || S.editingQ) { p.hidden = true; return; }
  p.hidden = false;
  const spans = [];
  const low = S.askText.toLowerCase();
  for (const [field, ev] of Object.entries(S.evidence)) {
    for (const piece of String(ev).split(" + ")) {
      const needle = piece.trim().toLowerCase();
      if (needle.length < 2) continue;
      let i = low.indexOf(needle);
      while (i >= 0 && spans.some((s) => i < s.end && i + needle.length > s.start)) i = low.indexOf(needle, i + 1);
      if (i >= 0) {
        // the reader may return a stem ("Diabet"): underline the whole word so no word is cut in two
        let a = i, b = i + needle.length;
        while (a > 0 && /[\p{L}\p{N}']/u.test(S.askText[a - 1])) a--;
        while (b < S.askText.length && /[\p{L}\p{N}]/u.test(S.askText[b])) b++;
        if (!spans.some((x) => a < x.end && b > x.start)) spans.push({ start: a, end: b, field });
      }
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const out = ["«"];
  let at = 0;
  for (const s of spans) {
    out.push(S.askText.slice(at, s.start));
    out.push(el("mark", { "data-field": s.field, title: t(s.field === "age_years" ? "age" : s.field) }, S.askText.slice(s.start, s.end)));
    at = s.end;
  }
  out.push(S.askText.slice(at), "»");
  if (!spans.length) out.push(el("span", { class: "read-none", text: t("readNothing") }));
  out.push(el("button", { type: "button", class: "link", onclick: () => { S.editingQ = true; render(); $("#ask-input").value = S.askText; $("#ask-input").focus(); } }, t("editQ")));
  fill(p, out);
}

/* the fact strip */
const MORE = ["nursing_home_resident", "vaccination_record_available", "contact_with_risk_persons", "stays_in_tbe_area", "injury", "dt_basic_complete", "history"];
function shownFacts() {
  const f = S.facts, q = S.decision?.question?.field;
  const age = f.age_years ?? (f.birth_date ? 99 : null);
  // age and canton are in the case line, vaccines are the column heads: the strip holds the health facts only
  const list = ["immunodeficiency", "conditions"];
  if (age == null || age < 50 || f.pregnant != null || q === "pregnant") list.push("pregnant");
  if (f.pregnant) list.push("pregnancy_week", "due_date");
  if (f.heart_failure_covid_criterion != null || q === "heart_failure_covid_criterion") list.push("heart_failure_covid_criterion");
  for (const k of MORE) {
    const set = k === "history" ? f.history.length : f[k] != null;
    if (set || q === k || (q || "").startsWith(k) || S.evidence[k]) list.push(k);
  }
  return list;
}
function renderFacts() {
  const box = $("#facts");
  if (S.error && !meta) { box.replaceChildren(); return; }
  const q = S.decision?.question?.field;
  const items = shownFacts().map((k) => {
    const v = k === "vaccines" ? factValue("vaccines", S.vaccines) : factValue(k, k === "age" ? null : S.facts[k]);
    const asked = q === k || (k === "age" && (q === "birth_date" || S.missing.includes("age"))) || (k === "canton" && S.missing.includes("canton")) || (k === "history" && (q || "").startsWith("history"));
    return el("button", { type: "button", class: `fact${asked ? " asked" : ""}`, "aria-expanded": String(S.editing === k), "data-fact": k,
      onclick: () => toggleEditor(k), onmouseenter: () => linkHL(k, true), onmouseleave: () => linkHL(k, false) },
    el("span", { class: "k", text: k === "age" ? t("age") : t(k) }),
    el("span", { class: `v${v == null ? " unknown" : ""}`, text: v ?? t("unknownL") }));
  });
  const remaining = MORE.filter((k) => !shownFacts().includes(k));
  if (remaining.length) items.push(el("button", { type: "button", class: "fact add", "aria-expanded": String(S.editing === "_more"),
    onclick: () => toggleEditor("_more") }, el("span", { class: "v", text: `+ ${t("moreFacts")}` })));
  fill(box, items);
}

function renderEditor() {
  const box = $("#editor");
  const k = S.editing;
  if (!k) { box.hidden = true; box.replaceChildren(); return; }
  box.hidden = false;
  const title = k === "_more" ? t("moreFacts") : k === "age" ? t("age") : t(k);
  const body = k === "_more"
    ? MORE.filter((m) => !shownFacts().includes(m)).map((m) => el("div", { class: "row" }, el("span", { class: "label", text: t(m) }), control(m)))
    : [el("div", { class: "row" }, control(k))];
  box.replaceChildren(el("h2", { id: "editor-h", text: title }), ...body,
    el("div", { class: "foot-row" }, el("button", { type: "button", class: "btn", onclick: () => toggleEditor(k) }, t("done"))));
}

function control(k) {
  const f = S.facts;
  const seg = (field, options) => el("div", { class: "seg", role: "group", "aria-label": t(field) },
    ...options.map(([v, label]) => el("button", { type: "button", "data-v": String(v), "aria-pressed": String(f[field] === v),
      onclick: () => setFact(field, v, { label: v === null ? null : label }) }, label)));
  const yn = (field) => seg(field, [[null, "?"], [false, t("no")], [true, t("yes")]]);
  switch (k) {
    case "age": return el("div", { class: "row" },
      el("input", { class: "field num", type: "number", min: 0, max: 120, inputmode: "numeric", value: f.age_years ?? "", "aria-label": t("age"),
        onchange: (e) => {
          const v = e.target.value === "" ? null : Number(e.target.value);
          if (v !== null && !(Number.isInteger(v) && v >= 0 && v <= 120)) { e.target.setCustomValidity(t("ageRange")); e.target.reportValidity(); return; }
          e.target.setCustomValidity("");
          setFact("age_years", v);
        } }),
      el("input", { class: "field", type: "date", value: f.birth_date ?? "", max: meta?.today, "aria-label": t("birth_date"),
        onchange: (e) => setFact("birth_date", e.target.value || null) }));
    case "canton": return el("select", { class: "field", "aria-label": t("canton"), onchange: (e) => setFact("canton", e.target.value || null) },
      el("option", { value: "", text: t("choose") }),
      ...(meta?.cantons || []).map((c) => el("option", { value: c.code, selected: c.code === f.canton, text: `${c.code} · ${c.name}` })));
    case "vaccines": return el("div", { class: "chips", role: "group", "aria-label": t("vaccines") },
      ...(meta?.vaccines || []).map((v) => el("button", { type: "button", class: "chip", "aria-pressed": String(S.vaccines.includes(v.id)),
        onclick: () => {
          const on = S.vaccines.includes(v.id);
          const next = meta.vaccines.map((x) => x.id).filter((x) => (x === v.id ? !on : S.vaccines.includes(x)));
          setFact("vaccines", next);
        } }, v.label[lang])));
    case "immunodeficiency": return seg("immunodeficiency", [[null, "?"], ["none", t("no")], ["moderate", t("imm_moderate")], ["severe", t("imm_severe")]]);
    case "pregnant": case "nursing_home_resident": case "vaccination_record_available": case "contact_with_risk_persons":
    case "stays_in_tbe_area": case "dt_basic_complete": case "heart_failure_covid_criterion": return yn(k);
    case "due_date": return el("input", { class: "field", type: "date", value: f.due_date ?? "", min: meta?.today, "aria-label": t(k),
      onchange: (e) => setFact(k, e.target.value || null) });
    case "injury": return seg("injury", [[null, "?"], ["none", t("inj_none")], ["clean_minor", t("inj_clean")], ["other_wound", t("inj_other")]]);
    case "pregnancy_week": return el("input", { class: "field num", type: "number", min: 1, max: 42, value: f.pregnancy_week ?? "", "aria-label": t(k),
      onchange: (e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== null && !(v >= 1 && v <= 42)) return; setFact(k, v); } });
    case "conditions": {
      const cur = f.conditions;
      return el("div", { class: "hist" },
        el("div", { class: "seg", role: "group", "aria-label": t("conditions") },
          el("button", { type: "button", "data-v": "null", "aria-pressed": String(cur === null), onclick: () => setFact("conditions", null) }, "?"),
          el("button", { type: "button", "aria-pressed": String(Array.isArray(cur) && !cur.length), onclick: () => setFact("conditions", []) }, t("none"))),
        el("div", { class: "chips" }, ...(meta?.conditions || []).map((c) => el("button", { type: "button", class: "chip", "aria-pressed": String(!!cur?.includes(c.code)),
          onclick: () => { const list = cur ? [...cur] : []; setFact("conditions", list.includes(c.code) ? list.filter((x) => x !== c.code) : [...list, c.code]); } }, c.label[lang]))));
    }
    case "history": {
      const h = f.history;
      const sel = el("select", { class: "field", "aria-label": t("vaccines") }, ...(meta?.vaccines || []).map((v) => el("option", { value: v.id, text: v.label[lang] })));
      const dt = el("input", { class: "field", type: "date", max: meta?.today, "aria-label": t("doseDate") });
      return el("div", { class: "hist" },
        ...h.map((d, i) => el("div", { class: "hist-row" },
          el("span", { text: vaxLabel(d.vaccine) }),
          el("input", { class: "field", type: "date", value: d.date, max: meta?.today, "aria-label": `${vaxLabel(d.vaccine)}: ${t("doseDate")}`,
            onchange: (e) => e.target.value && setFact("history", h.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)), { label: `${vaxShort(d.vaccine)} ${fmtDate(e.target.value)}` }) }),
          isYearOnly(i, d.date) ? el("span", { class: "hint", text: t("yearOnly") }) : null,
          el("button", { type: "button", class: "link", onclick: () => setFact("history", h.filter((_, j) => j !== i)) }, t("remove")))),
        el("div", { class: "hist-row" }, sel, dt, el("button", { type: "button", class: "btn", onclick: () => {
          if (!dt.value) { dt.focus(); return; }
          setFact("history", [...h, { vaccine: sel.value, date: dt.value }], { label: `${vaxShort(sel.value)} ${fmtDate(dt.value)}` });
        } }, t("addDose"))));
    }
    default: return el("span", { text: k });
  }
}

/* the board: matrix, bracket, panel */
function renderBoard() {
  const board = $("#board");
  const d = S.decision;
  const showPanel = !!d || (S.askText && S.missing.length && !S.error);
  board.classList.toggle("blank", !showPanel || !!S.error);
  board.classList.toggle("solo", !d);
  $("#coadmin").replaceChildren();
  if (!showPanel || S.error) { $("#matrix-wrap").replaceChildren(); $("#panel").replaceChildren(); return; }
  renderMatrix();
  renderPanel();
  if (d?.coadministration) {
    const co = d.coadministration, g = citeGroups(co.citations)[0];
    $("#coadmin").append(el("p", {}, el("b", { text: `${t("sameVisit")}: ` }), co.reason),
      g ? el("details", { class: "co-src" }, el("summary", { class: "cite" }, g.text),
        ...(co.citations || []).map((c) => el("blockquote", { lang: quoteLang(c) }, c.quote))) : null);
  }
  $("#version").textContent = d ? `${d.rules_version} · ${d.decision_id}` : "";
}

function renderMatrix() {
  const wrap = $("#matrix-wrap");
  const d = S.decision;
  if (!d) { wrap.replaceChildren(); wrap.hidden = true; return; }
  wrap.hidden = false;
  const many = d.vaccines.length > 2;
  const table = el("table", { class: `matrix${many ? " many" : ""}` },
    el("caption", { class: "sr", text: `${t("boardL")}: ${d.vaccines.map((v) => v.label).join(", ")}` }),
    el("colgroup", {}, el("col", { class: "layer" }), ...d.vaccines.map(() => el("col", { class: "vx" }))),
    el("thead", {}, el("tr", {}, el("td", { class: "corner" },
      el("button", { type: "button", class: "quiet", "aria-expanded": String(S.editing === "vaccines"), onclick: () => toggleEditor("vaccines") }, t("editVaccines"))),
    ...d.vaccines.map((v) => {
      const [name, sub] = splitLabel(v.label);
      const st = STATUS[v.status] || ["no", [v.status, v.status, v.status]];
      return el("th", { scope: "col", class: "vx-head" },
        el("span", { class: "vx-name", text: name }), sub ? el("span", { class: "vx-sub", text: sub }) : null,
        el("span", { class: `vx-status s-${st[0]}` }, glyph(st[0]), el("span", { class: "sr", text: `${t("status")}: ` }), st[1][LI[lang]],
          v.next_due ? el("span", { class: "vx-next", text: ` · ${t("next")} ${fmtDate(v.next_due)}` }) : null),
        el("button", { type: "button", class: "quiet", onclick: () => select({ vaccine: v.vaccine, calc: true }) }, t("showCalc")));
    }))),
    el("tbody", {}, ...LAYERS.map((l) => el("tr", { class: l.reform ? "reform" : null, "data-layer": l.key },
      el("th", { scope: "row" }, el("span", { class: "layer-name", text: l.name() }), el("span", { class: "layer-sub", text: l.sub() })),
      ...d.vaccines.map((v, i) => cellTd(v, l, i > 0 && sameReason(d, l)))))));
  if (many) table.style.setProperty("--n", d.vaccines.length); // the width rule lives in CSS, so the narrow layout can drop it
  wrap.replaceChildren(table);
  // only a frame that scrolls is a focusable, named region (keyboard users must be able to scroll it)
  for (const [a, v] of [["tabindex", "0"], ["role", "region"], ["aria-label", t("boardL")]]) many ? wrap.setAttribute(a, v) : wrap.removeAttribute(a);
}

// when every vaccine gives the same reason in a row, show it once; the others keep it for screen readers
const sameReason = (d, l) => d.vaccines.length > 1 && d.vaccines.every((v) => l.get(v).reason === l.get(d.vaccines[0]).reason);
function cellTd(v, l, dup = false) {
  const p = l.get(v);
  const key = `${v.vaccine}.${l.key}`;
  const st = vState(p.value);
  const was = S.changedKeys.get(key);
  const sel = S.selected && !S.selected.calc && S.selected.vaccine === v.vaccine && S.selected.layer === l.key;
  const groups = citeGroups(p.citations);
  return el("td", { class: `s-${st}${was ? " changed" : ""}${sel ? " selected" : ""}`, "data-key": key },
    el("div", { class: "cell", "data-vx": splitLabel(v.label)[0] },
      el("div", { class: "top" },
        el("button", { type: "button", class: "verdict", "aria-label": `${v.label}, ${layerFull(l)}: ${vLabel(p.value)}${was ? `. ${t("before")}: ${vLabel(was)}` : ""}`,
          onclick: () => select({ vaccine: v.vaccine, layer: l.key }) }, glyph(st), el("span", { class: "v", text: vLabel(p.value) })),
        was ? el("s", { class: "was", "aria-hidden": "true", title: t("before"), text: vLabel(was) }) : null),
      el("p", { class: `r${dup ? " dup" : ""}`, text: p.reason }),
      groups.length ? el("div", { class: "cites" }, ...groups.slice(0, 2).map((g) => el("button", { type: "button", class: "cite",
        onclick: () => select({ vaccine: v.vaccine, layer: l.key }) }, g.text)), groups.length > 2 ? el("span", { class: "more", text: `+${groups.length - 2}` }) : null) : null,
      el("p", { class: "pv", "aria-hidden": "true" })));
}

function select(s) {
  S.selected = s;
  for (const td of $$("#matrix-wrap td[data-key]")) td.classList.toggle("selected", !s.calc && td.dataset.key === `${s.vaccine}.${s.layer}`);
  if (matchMedia("(width < 64rem)").matches) {
    const sh = $("#sheet");
    fill($("#sheet-body"), evidenceNodes(true));
    if (!sh.open) sh.showModal();
    S.selected = null;
    return;
  }
  renderPanel(); // schedules the bracket
}

/* panel: question, receipt, evidence */
function panelMode() {
  if (S.selected) return "evidence";
  if (S.viewReceipt && S.lastChange) return "receipt";
  if (S.decision?.question || (!S.decision && S.askText && S.missing.length)) return "question";
  if (S.lastChange) return "receipt";
  return "ready";
}
function renderPanel() {
  const box = $("#panel");
  if (!S.decision && !(S.askText && S.missing.length)) { box.replaceChildren(); return; }
  const mode = panelMode();
  // the panel is rebuilt when previews arrive; focus inside it must survive, or a keyboard user lands on the page body
  const a = box.contains(document.activeElement) ? document.activeElement : null;
  const back = a && (a.id ? `#${a.id}` : a.classList.contains("q-opt") ? [...$$(".q-opt", box)].indexOf(a) : "#panel-h");
  box.className = `panel${mode === "ready" || mode === "evidence" ? " calm" : ""}`;
  box.dataset.mode = mode;
  if (mode === "evidence") fill(box, evidenceNodes(false));
  else if (mode === "question") fill(box, S.lastChange ? el("div", { class: "prior" }, ...receiptHead(false),
    S.lastChange.n ? el("button", { type: "button", class: "quiet show-changes", onclick: () => { S.viewReceipt = true; renderPanel(); } }, t("whatChanged")) : null) : null, questionNodes());
  else if (mode === "receipt") fill(box, receiptNodes());
  else box.replaceChildren(el("h2", { id: "panel-h", tabindex: "-1", text: t("readyH") }), el("p", { class: "ready-p", text: t("readyP") }));
  if (back != null && back !== -1) ((typeof back === "number" ? $$(".q-opt", box)[back] : $(back, box)) || $("#panel-h"))?.focus({ preventScroll: true });
  requestAnimationFrame(drawBracket);
}

function questionNodes() {
  const d = S.decision;
  let q = d?.question;
  if (!q) q = { field: S.missing[0] === "age" ? "age_years" : S.missing[0], text: S.missing[0] === "canton" ? t("needCanton") : t("needAge"), options: [] };
  const nodes = [el("p", { class: "kick", text: t("openQ") }), el("h2", { id: "panel-h", class: "q-text", tabindex: "-1", text: q.text })];
  const opts = el("div", { class: "q-opts", role: "group", "aria-labelledby": "panel-h" });
  if (q.options?.length) {
    const many = q.field === "conditions";
    const all = q.options.map((o, i) => ({ ...o, idx: i }));
    if (many) all.unshift({ value: "__none__", label: t("noneOfThese"), idx: q.options.length });
    if (many) {
      opts.classList.add("many");
      nodes.push(el("input", { type: "search", class: "field q-find", placeholder: t("findCond"), "aria-label": t("findCond"),
        oninput: (e) => { const s = e.target.value.trim().toLowerCase(); for (const b of $$(".q-opt", opts)) b.hidden = !!s && !b.textContent.toLowerCase().includes(s); } }));
    }
    opts.append(el("p", { class: "q-cols", "aria-hidden": "true" }, el("span", { text: t("answerCol") }), el("span", { text: t("changesCol") })));
    for (const o of all) {
      const value = o.value === "__none__" ? [] : many ? [o.value] : o.value;
      const k = S.previews?.[o.idx]?.changes.size;
      const [head, ex] = splitLabel(o.label);
      // the accessible name comes from the visible text plus a hidden "changes", so it contains what is seen
      opts.append(el("button", { type: "button", class: "q-opt",
        onclick: () => { hoverArmed = false; clearPreview(); S.focusPanel = setFact(...answerAs(q.field, value), { label: head }); },
        onmouseenter: () => showPreview(o.idx), onmouseleave: clearPreview,
        onfocus: (e) => e.target.matches(":focus-visible") && showPreview(o.idx, "focus"), onblur: clearPreview },
      el("span", { class: "o-l" }, el("span", { class: "o-h", text: head }), ex ? el("span", { class: "o-x", text: ex }) : null),
      el("span", { class: `o-n${k === 0 ? " zero" : ""}` }, el("span", { class: "sr", text: `${t("changesCol")} ` }), k == null ? "…" : String(k))));
    }
  } else if (q.field === "canton") {
    opts.append(el("select", { class: "field", "aria-labelledby": "panel-h", onchange: (e) => e.target.value && setFact("canton", e.target.value) },
      el("option", { value: "", text: t("choose") }), ...(meta?.cantons || []).map((c) => el("option", { value: c.code, text: `${c.code} · ${c.name}` }))));
  } else {
    const hist = /^history\[(\d+)\]\.date$/.exec(q.field);
    const isDate = q.field === "birth_date" || q.field === "due_date" || !!hist;
    const inp = el("input", { class: `field${isDate ? "" : " num"}`, type: isDate ? "date" : "number", "aria-labelledby": "panel-h", max: isDate && q.field !== "due_date" ? meta?.today : null, min: q.field === "due_date" ? meta?.today : isDate ? null : 0 });
    if (hist) { const y = S.yearOnly.find(([j]) => j === Number(hist[1]))?.[1]; if (y) { inp.min = `${y}-01-01`; inp.max = `${y}-12-31` > meta.today ? meta.today : `${y}-12-31`; } }
    const go = () => {
      if (!inp.value) { inp.focus(); return; }
      const label = hist ? `${vaxShort(S.facts.history[Number(hist[1])].vaccine)} ${fmtDate(inp.value)}` : null;
      setFact(...answerAs(q.field, isDate ? inp.value : Number(inp.value)), { label });
    };
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    opts.append(el("div", { class: "q-input" }, inp, el("button", { type: "button", class: "btn primary", onclick: go }, t("apply"))));
  }
  nodes.push(opts);
  if (q.options?.length) nodes.push(el("p", { class: "q-hint", text: t("previewHint") }));
  return nodes;
}
function groupByVaccine(keys) {
  const m = new Map();
  for (const k of keys) { const i = k.indexOf("."); const vx = k.slice(0, i), layer = k.slice(i + 1); if (!m.has(vx)) m.set(vx, []); m.get(vx).push(layer); }
  const order = (S.decision?.vaccines || []).map((v) => v.vaccine);
  return [...m.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([vx, ls]) => [vx, LAYERS.map((l) => l.key).filter((k) => ls.includes(k))]);
}

const quoteLang = (c) => (c.doc_id === "T01" ? "en" : "de"); // the cantonal table is English, the BAG documents German
const quoteNote = (c) => (c.quote && quoteLang(c) !== lang ? t(`quoteIn_${quoteLang(c)}`) : "");
const changedN = (n, added = 0) => {
  if (added && !n) return t("added", { n: added }); // a vaccine was added: its verdicts are new, not changed
  const c = n === 0 ? t("changed0") : n === 1 ? t("changed1") : t("changed", { n });
  return added ? `${c} · ${t("added", { n: added })}` : c;
};
function receiptHead(asHeading = true) {
  const c = S.lastChange;
  const editKey = c.field === "age_years" || c.field === "birth_date" ? "age" : c.field;
  const label = t(editKey);
  const to = c.to ?? factValue(c.field, c.field === "vaccines" ? S.vaccines : S.facts[c.field]) ?? t("unknownL");
  return [el("div", { class: "receipt-head" },
    el("p", { class: "fromto" }, el("span", { class: "k", text: `${label} ` }),
      c.from != null || c.to != null ? [el("s", { text: c.from ?? t("unknownL") }), el("span", { class: "arrow", "aria-hidden": "true", text: " → " })] : null, el("b", { text: to })),
    el("button", { type: "button", class: "quiet", onclick: () => { toggleEditor(editKey); $("#editor")?.scrollIntoView({ block: "nearest" }); } }, t("change"))),
  el(asHeading ? "h2" : "p", { class: "receipt-n", id: asHeading ? "panel-h" : null, tabindex: asHeading ? "-1" : null, text: changedN(c.n, c.added) })];
}
function receiptNodes() {
  const nodes = S.decision?.question ? [el("button", { type: "button", class: "quiet ev-back", onclick: () => { S.viewReceipt = false; renderPanel(); } }, t("backToQ")), ...receiptHead()] : receiptHead();
  const groups = groupByVaccine([...S.changedKeys.keys()]);
  if (!groups.length) return nodes;
  if (groups.length > 1) {
    nodes.push(el("div", { class: "seg tabs", role: "group", "aria-label": t("vaccines") }, ...groups.map(([vx, ls]) => el("button", { type: "button", "aria-pressed": String(vx === (S.focusVx || groups[0][0])),
      onclick: () => { S.focusVx = vx; renderPanel(); } }, vaxShort(vx), el("span", { class: "n", text: ` ${ls.length}` })))));
  }
  const vx = S.focusVx || groups[0][0];
  const v = S.decision.vaccines.find((x) => x.vaccine === vx);
  const regs = termsFor([S.lastChange.field]);
  (groups.find((g) => g[0] === vx)?.[1] || []).forEach((layer, i) => {
    const l = layerOf(layer), p = l.get(v), old = S.changedKeys.get(`${vx}.${layer}`);
    const c = decisive(p.citations, regs)[0]?.c;
    const short = citeGroups(c ? [c] : [])[0]?.text;
    const meta2 = c ? [c.title, c.section && c.doc_id !== "T01" ? c.section : null, c.version, quoteNote(c)].filter(Boolean).join(" · ") : "";
    nodes.push(el("details", { class: "change", "data-key": `${vx}.${layer}`, open: i === 0 },
      el("summary", {}, el("span", { class: "c-what", text: layerFull(l) }),
        el("span", { class: "c-val" }, el("s", { text: vLabel(old) }), el("span", { "aria-hidden": "true", text: " → " }), el("b", { class: `s-${vState(p.value)}`, text: vLabel(p.value) })),
        short ? el("span", { class: "c-cite", text: short }) : null),
      c ? el("p", { class: "c-src", text: meta2 }) : null,
      c?.quote ? el("blockquote", { lang: quoteLang(c) }, ...highlight(c.quote, regs).nodes) : null,
      el("p", { class: "c-links" }, el("button", { type: "button", class: "quiet", onclick: () => select({ vaccine: vx, layer }) }, t("sourceFor")),
        c?.url ? el("a", { class: "quiet", href: c.url, target: "_blank", rel: "noopener noreferrer" }, t("original")) : null)));
  });
  return nodes;
}

function evidenceNodes(inSheet) {
  const s = S.selected;
  const v = s && S.decision?.vaccines.find((x) => x.vaccine === s.vaccine);
  if (!v) return [];
  const back = inSheet ? null : el("button", { type: "button", class: "quiet ev-back", onclick: () => { S.selected = null; renderMatrix(); renderPanel(); } }, t("back"));
  const hid = inSheet ? null : "panel-h";
  if (s.calc) {
    return [back, el("p", { class: "ev-title", text: v.label }), el("h2", { id: hid, tabindex: "-1", text: t("calc") }),
      el("dl", { class: "calc" }, ...(v.calculation || []).map((c) => el("div", {}, el("dt", { text: c.step }), el("dd", {}, c.value || null, c.rule_id ? el("span", { class: "rid", text: c.rule_id }) : null)))),
      ...(v.conflicts || []).map((cf) => {
        // winner and loser are the two sources in conflict; name each by document and page
        const name = (c) => [c?.title, c?.page != null ? `${t("page")} ${c.page}` : null, c?.section].filter(Boolean).join(" · ");
        return el("div", { class: "conflict" }, el("b", { text: `${t("ruleConflict")}: ` }), `${name(cf.winner)} ${t("wins")} ${name(cf.loser)}`,
          cf.precedence_rule ? el("span", { class: "why", text: ` (${t(cf.precedence_rule)})` }) : null);
      })];
  }
  const l = layerOf(s.layer), p = l.get(v), st = vState(p.value);
  const fields = [S.lastChange?.field, s.layer === "pharmacy" ? "canton" : null, s.layer === "recommended" || s.layer.startsWith("coverage") ? "age" : null,
    S.facts.immunodeficiency && S.facts.immunodeficiency !== "none" ? "immunodeficiency" : null, S.facts.pregnant ? "pregnant" : null].filter(Boolean);
  const regs = termsFor(fields);
  const ordered = decisive(p.citations, regs);
  return [back,
    el("p", { class: "ev-title", text: `${splitLabel(v.label)[0]} · ${layerFull(l)}` }),
    el("h2", { id: hid, tabindex: "-1", class: `ev-value s-${st}` }, glyph(st), vLabel(p.value)),
    el("p", { class: "ev-reason", text: p.reason }),
    el("p", { class: "ev-rule", text: p.rule_id }),
    ordered.length ? el("h3", { class: "ev-h", text: `${t("sources")} (${ordered.length})` }) : null,
    ...ordered.map(({ c }) => el("div", { class: "slip" },
      el("div", { class: "slip-doc", text: c.title }),
      el("div", { class: "slip-meta", text: [c.page != null ? `${t("page")} ${c.page}` : null, c.section, c.version, quoteNote(c)].filter(Boolean).join(" · ") }),
      c.quote ? el("blockquote", { lang: quoteLang(c) }, ...highlight(c.quote, regs).nodes) : null,
      c.url ? el("a", { class: "quiet", href: c.url, target: "_blank", rel: "noopener noreferrer" }, t("original")) : null)),
    v.calculation?.length ? el("button", { type: "button", class: "quiet calc-btn", onclick: () => select({ vaccine: v.vaccine, calc: true }) }, t("showCalc")) : null];
}

/* preview of an answer before it is given */
let hoverArmed = true;
document.addEventListener("pointermove", () => { hoverArmed = true; });
function showPreview(i, how = "hover") {
  clearPreview();
  if (how === "hover" && !hoverArmed) return;
  const p = S.previews?.[i];
  if (!p) return;
  const nd = sig(p.decision);
  for (const k of p.changes.keys()) {
    const td = document.querySelector(`#matrix-wrap td[data-key="${CSS.escape(k)}"]`);
    if (!td) continue;
    td.classList.add("previewing");
    // the future verdict, drawn in its own state colour, over the dimmed present one
    const nv = nd.get(k), ns = vState(nv);
    $(".pv", td).replaceChildren(el("span", { class: `pv-v s-${ns}` }, glyph(ns), vLabel(nv)));
  }
}
function clearPreview() {
  for (const td of $$("#matrix-wrap td.previewing")) { td.classList.remove("previewing"); $(".pv", td).replaceChildren(); }
}

/* the bracket: from the changed rows of the focus vaccine to the receipt */
function drawBracket() {
  const br = $("#bracket");
  br.replaceChildren();
  if (!S.changedKeys.size || !S.focusVx || !["receipt", "question"].includes($("#panel").dataset.mode) || getComputedStyle(br).display === "none") return;
  const vx = S.focusVx;
  const tds = $$(`#matrix-wrap td[data-key^="${CSS.escape(vx)}."]`).filter((td) => S.changedKeys.has(td.dataset.key));
  if (!tds.length) return;
  const top0 = br.getBoundingClientRect().top;
  const ys = tds.map((td) => { const r = td.getBoundingClientRect(); return r.top - top0 + Math.min(r.height / 2, 28); });
  const a = Math.min(...ys), b = Math.max(...ys);
  const line = el("div", { class: "b-line" }); line.style.top = `${a}px`; line.style.height = `${Math.max(b - a, 2)}px`;
  br.append(line);
  for (const y of ys) { const tk = el("div", { class: "b-tick" }); tk.style.top = `${y - 1}px`; br.append(tk); }
  const out = el("div", { class: "b-out" }); out.style.top = `${(a + b) / 2 - 1}px`; br.append(out);
}
new ResizeObserver(() => requestAnimationFrame(drawBracket)).observe(document.body);

/* empty and error states */
function renderIntro() {
  const box = $("#intro");
  box.replaceChildren();
  if (S.error) {
    const down = S.error.code === "network";
    box.append(el("h2", { text: down ? t("apiDown") : t("inputErr") }));
    if (down) box.append(el("p", { text: t("apiDownP", { api: API }) }), el("pre", {}, el("code", { text: `cd backend && DATAPACK_DIR=… python3 -m navigator.server --port ${new URL(API, location.href).port || 8000}` })));
    else box.append(el("p", { text: S.error.message }));
    box.append(el("button", { type: "button", class: "btn", onclick: () => (meta ? refresh() : boot()) }, t("retry")));
    return;
  }
  if (S.askText || S.decision || ready()) return;
  box.append(el("p", { text: t("emptyP") }), el("h2", { text: t("examples") }),
    el("ol", {}, ...EXAMPLES.map((ex) => el("li", {}, el("span", { class: "tag", text: ex.lang.toUpperCase() }),
      el("button", { type: "button", class: "link", lang: ex.lang, onclick: () => { $("#ask-input").value = ex.text; readQuestion(ex.text); } }, ex.text)))));
}

function setBusy(on) {
  document.body.toggleAttribute("aria-busy", on);
  const b = $("#ask-form button[type=submit]");
  if (b) b.disabled = on;
}

const EXAMPLES = [
  { lang: "de", text: "Guten Tag, ich bin 67 Jahre alt und wohne in Zürich. Kann ich die Impfung gegen Grippe und gegen Gürtelrose bei Ihnen machen, und zahlt das die Krankenkasse?" },
  { lang: "fr", text: "Bonjour, j'ai 72 ans, je vis à Lausanne. Je voudrais le vaccin contre la grippe et le Covid. Est-ce remboursé ?" },
  { lang: "en", text: "Hi, I'm 34 weeks pregnant and live in Bern. My midwife said I should get the whooping cough and RSV shots. Can I get them here?" },
];

/* ---------------- wiring ---------------- */
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-action]");
  if (a?.dataset.action === "reset") { e.preventDefault(); reset(); }
  if (a?.dataset.action === "close-sheet") $("#sheet").close();
  const l = e.target.closest("[data-lang]");
  if (l) setLang(l.dataset.lang);
});
$("#sheet").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$("#ask-form").addEventListener("submit", (e) => { e.preventDefault(); readQuestion($("#ask-input").value, { fromForm: true }); });
$("#ask-input").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); readQuestion(e.target.value, { fromForm: true }); } });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (S.editing) toggleEditor(S.editing);
  else if (S.selected && !$("#sheet").open) { // close the source or calculation in the panel, back to the cell that opened it
    const s = S.selected;
    S.selected = null; renderMatrix(); renderPanel();
    const i = S.decision.vaccines.findIndex((v) => v.vaccine === s.vaccine);
    (s.calc ? $$(".vx-head .quiet")[i] : $(`td[data-key="${CSS.escape(`${s.vaccine}.${s.layer}`)}"] .verdict`))?.focus({ preventScroll: true });
  }
});

async function boot() {
  document.documentElement.lang = lang;
  paintStatic();
  try {
    meta = await api("/api/meta");
    S.error = null;
  } catch (e) { S.error = e; }
  render();
  const q = new URLSearchParams(location.search).get("q");
  if (q) dropQuestionFromUrl(); // a person's question never stays in the address bar or the history
  if (q && meta) { $("#ask-input").value = q; readQuestion(q); }
}
function dropQuestionFromUrl() {
  const u = new URL(location.href);
  if (!u.searchParams.has("q")) return;
  u.searchParams.delete("q");
  history.replaceState(null, "", u.pathname + u.search + u.hash);
}
boot();
