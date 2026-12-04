import { Lang } from './types';

export const UI_TEXT: Record<
  Lang,
  {
    title: string;
    subtitle: string;
    todayBadge: string;
    mockBadge: string;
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
  }
> = {
  de: {
    title: 'ClaroTech Impf-Navigator',
    subtitle: 'Schweizer Apotheken-Entscheidungshilfe',
    todayBadge: 'Heute: 05.12.2026',
    mockBadge: 'Offline-Demo-Modus',
    patientTitle: 'Patientensituation',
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
    bookletTitle: 'Impfausweis-Leser (Part B)',
    bookletUpload: 'Impfausweis-Foto hochladen oder Beispiel laden',
    bookletEmpty: 'Noch kein Impfausweis geladen.',
    unclearLabel: 'Unklar — bitte bestätigen',
    confirmDate: 'Datum übernehmen',
    decisiveQuestion: 'Entscheidende Rückfrage',
    recommended: 'Empfehlung (BAG/EKIF)',
    pharmacy: 'Apotheke (Kanton)',
    coverageToday: 'OKP Heute',
    coverage2027: 'OKP ab 01.01.2027',
    showCalc: 'Berechnung zeigen',
    hideCalc: 'Berechnung ausblenden',
    showSources: 'Quellen zeigen',
    hideSources: 'Quellen ausblenden',
    patientExplainerTitle: 'Patienten-Erklärung (Part A)',
    patientExplainerNote: 'Neutrale Information in einfacher Sprache zum Mitgeben.',
  },
  fr: {
    title: 'ClaroTech Navigateur Vaccinal',
    subtitle: 'Aide à la décision pour pharmacies suisses',
    todayBadge: 'Aujourd’hui : 05.12.2026',
    mockBadge: 'Mode démo hors-ligne',
    patientTitle: 'Situation du patient',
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
    bookletTitle: 'Lecteur de carnet (Part B)',
    bookletUpload: 'Téléverser une photo ou charger un exemple',
    bookletEmpty: 'Aucun carnet chargé.',
    unclearLabel: 'Incertain — à confirmer',
    confirmDate: 'Confirmer la date',
    decisiveQuestion: 'Question décisive',
    recommended: 'Recommandation (OFSP)',
    pharmacy: 'Pharmacie (Canton)',
    coverageToday: 'AOS Aujourd’hui',
    coverage2027: 'AOS dès 01.01.2027',
    showCalc: 'Voir le calcul',
    hideCalc: 'Masquer le calcul',
    showSources: 'Voir les sources',
    hideSources: 'Masquer les sources',
    patientExplainerTitle: 'Explication patient (Part A)',
    patientExplainerNote: 'Information neutre en langage simple pour le patient.',
  },
  en: {
    title: 'ClaroTech Vaccine Navigator',
    subtitle: 'Swiss Pharmacy Decision Support',
    todayBadge: 'Today: 05.12.2026',
    mockBadge: 'Offline Demo Mode',
    patientTitle: 'Patient Situation',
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
    bookletTitle: 'Booklet Reader (Part B)',
    bookletUpload: 'Upload booklet photo or load sample',
    bookletEmpty: 'No booklet loaded yet.',
    unclearLabel: 'Unclear — please confirm',
    confirmDate: 'Confirm date',
    decisiveQuestion: 'Decisive Follow-up Question',
    recommended: 'Recommendation (FOPH)',
    pharmacy: 'Pharmacy (Canton)',
    coverageToday: 'OKP Today',
    coverage2027: 'OKP from 01.01.2027',
    showCalc: 'Show calculation',
    hideCalc: 'Hide calculation',
    showSources: 'Show sources',
    hideSources: 'Hide sources',
    patientExplainerTitle: 'Patient Explainer (Part A)',
    patientExplainerNote: 'Neutral, plain-language summary for the patient.',
  },
  it: {
    title: 'ClaroTech Navigatore Vaccinale',
    subtitle: 'Supporto decisionale per farmacie svizzere',
    todayBadge: 'Oggi: 05.12.2026',
    mockBadge: 'Modalità demo offline',
    patientTitle: 'Situazione del paziente',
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
    bookletTitle: 'Lettore libretto (Part B)',
    bookletUpload: 'Carica foto o esempio',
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
    patientExplainerTitle: 'Spiegazione paziente (Part A)',
    patientExplainerNote: 'Informazione neutra in linguaggio semplice.',
  },
};
