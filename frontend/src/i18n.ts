import { Lang } from './types';

export interface UiStrings {
  title: string;
  subtitle: string;
  todayBadge: string;
  mockBadge: string;
  navAssessment: string;
  navSources: string;
  navAbout: string;
  newAssessment: string;
  patientTitle: string;
  canton: string;
  birthDate: string;
  pregnant: string;
  immunodeficiency: string;
  recordAvailable: string;
  unknown: string;
  yes: string;
  no: string;
  none: string;
  moderate: string;
  severe: string;
  decideBtn: string;
  bookletTitle: string;
  bookletUpload: string;
  bookletEmpty: string;
  unclearLabel: string;
  confirmDate: string;
  decisiveQuestion: string;
  recommended: string;
  pharmacy: string;
  coverageToday: string;
  coverage2027: string;
  showCalc: string;
  hideCalc: string;
  showSources: string;
  hideSources: string;
  patientExplainerTitle: string;
  patientExplainerNote: string;
  printExplainer: string;
  replayModeLabel: string;
  confirmedLabel: string;
  voiceInputBtn: string;
  voiceListening: string;
  voiceUnsupported: string;
  pageLabel: string;
  bookletPreviewAlt: string;
  sourcesPageTitle: string;
  sourcesPageIntro: string;
  aboutPageTitle: string;
  aboutPageBody: string;
  footerDisclaimer: string;
}

export const UI_TEXT: Record<Lang, UiStrings> = {
  de: {
    title: 'VaxGuide CH',
    subtitle: 'Apotheken-Impfnavigator',
    todayBadge: 'Heute: 05.12.2026',
    mockBadge: 'Demo-Daten (Offline)',
    navAssessment: 'Neue Beurteilung',
    navSources: 'Referenzquellen',
    navAbout: 'Über',
    newAssessment: 'Neue Beurteilung',
    patientTitle: '1. Patientendaten',
    canton: 'Kanton',
    birthDate: 'Geburtsdatum',
    pregnant: 'Schwanger',
    immunodeficiency: 'Immunschwäche',
    recordAvailable: 'Impfausweis vorhanden',
    unknown: 'Unbekannt',
    yes: 'Ja',
    no: 'Nein',
    none: 'Keine',
    moderate: 'Moderat',
    severe: 'Schwer',
    decideBtn: 'Entscheid prüfen',
    bookletTitle: '2. Impfausweis-Leser',
    bookletUpload: 'Beispiel-Impfausweis laden',
    bookletEmpty: 'Noch kein Impfausweis geladen.',
    unclearLabel: 'Unklar — bitte bestätigen',
    confirmDate: 'Datum übernehmen',
    decisiveQuestion: 'Entscheidende Rückfrage',
    recommended: 'Empfehlung (BAG/EKIF)',
    pharmacy: 'Apotheke (Kanton)',
    coverageToday: 'Grundversicherung (OKP) Heute',
    coverage2027: 'Grundversicherung (OKP) ab 01.01.2027',
    showCalc: 'Berechnung zeigen',
    hideCalc: 'Berechnung ausblenden',
    showSources: 'Quellen zeigen',
    hideSources: 'Quellen ausblenden',
    patientExplainerTitle: 'Patienten-Erklärung',
    patientExplainerNote: 'Neutrale Information in einfacher Sprache zum Mitgeben.',
    printExplainer: 'Drucken / Speichern',
    replayModeLabel: 'Offline-Replay-Modus',
    confirmedLabel: 'Bestätigt',
    voiceInputBtn: 'Spracheingabe (lokal)',
    voiceListening: 'Hört zu… (klicken zum Stoppen)',
    voiceUnsupported: 'Browser-Spracherkennung nicht verfügbar.',
    pageLabel: 'S.',
    bookletPreviewAlt: 'Vorschau Impfausweis',
    sourcesPageTitle: 'Referenzquellen',
    sourcesPageIntro: 'Alle Entscheide stützen sich auf den Schweizerischen Impfplan 2026, das KLV-Referenzdokument ab 01.01.2027 und die kantonale Tabelle (Stand 02.12.2026).',
    aboutPageTitle: 'Über VaxGuide CH',
    aboutPageBody: 'VaxGuide CH unterstützt Schweizer Apothekerinnen und Apotheker bei der Impfabklärung in unter 30 Sekunden. Es werden keine Patientendaten im Browser gespeichert.',
    footerDisclaimer: 'Hackathon-Prototyp mit fiktiven Daten — kein offizieller Dienst. Keine Patientendaten gespeichert.',
  },
  fr: {
    title: 'VaxGuide CH',
    subtitle: 'Navigateur vaccinal pour pharmacies',
    todayBadge: 'Aujourd’hui : 05.12.2026',
    mockBadge: 'Données démo (hors-ligne)',
    navAssessment: 'Nouvelle évaluation',
    navSources: 'Sources de référence',
    navAbout: 'À propos',
    newAssessment: 'Nouvelle évaluation',
    patientTitle: '1. Données du patient',
    canton: 'Canton',
    birthDate: 'Date de naissance',
    pregnant: 'Enceinte',
    immunodeficiency: 'Immunodéficience',
    recordAvailable: 'Carnet disponible',
    unknown: 'Inconnu',
    yes: 'Oui',
    no: 'Non',
    none: 'Aucune',
    moderate: 'Modérée',
    severe: 'Sévère',
    decideBtn: 'Vérifier la décision',
    bookletTitle: '2. Lecteur de carnet',
    bookletUpload: 'Charger un exemple de carnet',
    bookletEmpty: 'Aucun carnet chargé.',
    unclearLabel: 'Incertain — à confirmer',
    confirmDate: 'Confirmer la date',
    decisiveQuestion: 'Question décisive',
    recommended: 'Recommandation (OFSP/CFV)',
    pharmacy: 'Pharmacie (Canton)',
    coverageToday: 'Assurance obligatoire des soins (AOS) Aujourd’hui',
    coverage2027: 'Assurance obligatoire des soins (AOS) dès 01.01.2027',
    showCalc: 'Voir le calcul',
    hideCalc: 'Masquer le calcul',
    showSources: 'Voir les sources',
    hideSources: 'Masquer les sources',
    patientExplainerTitle: 'Explication patient',
    patientExplainerNote: 'Information neutre en langage simple pour le patient.',
    printExplainer: 'Imprimer / Enregistrer',
    replayModeLabel: 'Mode replay hors-ligne',
    confirmedLabel: 'Confirmé',
    voiceInputBtn: 'Saisie vocale (locale)',
    voiceListening: 'Écoute en cours… (cliquer pour arrêter)',
    voiceUnsupported: 'Reconnaissance vocale du navigateur indisponible.',
    pageLabel: 'p.',
    bookletPreviewAlt: 'Aperçu du carnet',
    sourcesPageTitle: 'Sources de référence',
    sourcesPageIntro: 'Toutes les décisions s’appuient sur le Plan de vaccination suisse 2026, le document de référence OPAS dès le 01.01.2027 et le tableau cantonal (état 02.12.2026).',
    aboutPageTitle: 'À propos de VaxGuide CH',
    aboutPageBody: 'VaxGuide CH aide les pharmaciennes et pharmaciens suisses à évaluer le statut vaccinal en moins de 30 secondes. Aucune donnée patient n’est enregistrée dans le navigateur.',
    footerDisclaimer: 'Prototype hackathon avec données fictives — pas un service officiel. Aucune donnée patient enregistrée.',
  },
  en: {
    title: 'VaxGuide CH',
    subtitle: 'Pharmacy Vaccination Navigator',
    todayBadge: 'Today: 05.12.2026',
    mockBadge: 'Demo data (offline)',
    navAssessment: 'New assessment',
    navSources: 'Reference sources',
    navAbout: 'About',
    newAssessment: 'New assessment',
    patientTitle: '1. Patient Information',
    canton: 'Canton',
    birthDate: 'Birth Date',
    pregnant: 'Pregnant',
    immunodeficiency: 'Immunodeficiency',
    recordAvailable: 'Vaccination record available',
    unknown: 'Unknown',
    yes: 'Yes',
    no: 'No',
    none: 'None',
    moderate: 'Moderate',
    severe: 'Severe',
    decideBtn: 'Check Decision',
    bookletTitle: '2. Booklet Reader',
    bookletUpload: 'Load sample booklet',
    bookletEmpty: 'No booklet loaded yet.',
    unclearLabel: 'Unclear — please confirm',
    confirmDate: 'Confirm date',
    decisiveQuestion: 'Decisive Follow-up Question',
    recommended: 'Recommendation (FOPH)',
    pharmacy: 'Pharmacy (Canton)',
    coverageToday: 'Compulsory health insurance Today',
    coverage2027: 'Compulsory health insurance from 01.01.2027',
    showCalc: 'Show calculation',
    hideCalc: 'Hide calculation',
    showSources: 'Show sources',
    hideSources: 'Hide sources',
    patientExplainerTitle: 'Patient Explainer',
    patientExplainerNote: 'Neutral, plain-language summary for the patient.',
    printExplainer: 'Print / Save',
    replayModeLabel: 'Offline Replay Mode',
    confirmedLabel: 'Confirmed',
    voiceInputBtn: 'Voice input (local)',
    voiceListening: 'Listening… (click to stop)',
    voiceUnsupported: 'Browser speech recognition unavailable.',
    pageLabel: 'p.',
    bookletPreviewAlt: 'Booklet preview',
    sourcesPageTitle: 'Reference Sources',
    sourcesPageIntro: 'All decisions are based on the Swiss Vaccination Plan 2026, the KLV reference document from 01.01.2027, and the cantonal table (frozen 02.12.2026).',
    aboutPageTitle: 'About VaxGuide CH',
    aboutPageBody: 'VaxGuide CH helps Swiss pharmacists assess vaccination status in under 30 seconds. No patient data is stored in the browser.',
    footerDisclaimer: 'Hackathon prototype using fictional data — not an official government service. No patient data stored.',
  },
  it: {
    title: 'VaxGuide CH',
    subtitle: 'Navigatore vaccinale per farmacie',
    todayBadge: 'Oggi: 05.12.2026',
    mockBadge: 'Dati demo (offline)',
    navAssessment: 'Nuova valutazione',
    navSources: 'Fonti di riferimento',
    navAbout: 'Informazioni',
    newAssessment: 'Nuova valutazione',
    patientTitle: '1. Dati del paziente',
    canton: 'Cantone',
    birthDate: 'Data di nascita',
    pregnant: 'Incinta',
    immunodeficiency: 'Immunodeficienza',
    recordAvailable: 'Libretto disponibile',
    unknown: 'Sconosciuto',
    yes: 'Sì',
    no: 'No',
    none: 'Nessuna',
    moderate: 'Moderata',
    severe: 'Severa',
    decideBtn: 'Verifica decisione',
    bookletTitle: '2. Lettore libretto',
    bookletUpload: 'Carica esempio di libretto',
    bookletEmpty: 'Nessun libretto caricato.',
    unclearLabel: 'Incerto — confermare',
    confirmDate: 'Conferma data',
    decisiveQuestion: 'Domanda decisiva',
    recommended: 'Raccomandazione (UFSP)',
    pharmacy: 'Farmacia (Cantone)',
    coverageToday: 'AOMS Oggi',
    coverage2027: 'AOMS dal 01.01.2027',
    showCalc: 'Mostra calcolo',
    hideCalc: 'Nascondi calcolo',
    showSources: 'Mostra fonti',
    hideSources: 'Nascondi fonti',
    patientExplainerTitle: 'Spiegazione paziente',
    patientExplainerNote: 'Informazione neutra in linguaggio semplice.',
    printExplainer: 'Stampa / Salva',
    replayModeLabel: 'Modalità replay offline',
    confirmedLabel: 'Confermato',
    voiceInputBtn: 'Input vocale (locale)',
    voiceListening: 'In ascolto… (clicca per fermare)',
    voiceUnsupported: 'Riconoscimento vocale del browser non disponibile.',
    pageLabel: 'p.',
    bookletPreviewAlt: 'Anteprima libretto',
    sourcesPageTitle: 'Fonti di riferimento',
    sourcesPageIntro: 'Tutte le decisioni si basano sul Piano di vaccinazione svizzero 2026, sul documento di riferimento OPre dal 01.01.2027 e sulla tabella cantonale (02.12.2026).',
    aboutPageTitle: 'Informazioni su VaxGuide CH',
    aboutPageBody: 'VaxGuide CH aiuta i farmacisti svizzeri a valutare lo stato vaccinale in meno di 30 secondi. Nessun dato del paziente viene salvato nel browser.',
    footerDisclaimer: 'Prototipo hackathon con dati fittizi — non un servizio ufficiale. Nessun dato del paziente salvato.',
  },
};
