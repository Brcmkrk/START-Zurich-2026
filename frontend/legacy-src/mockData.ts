import { BookletRead, DecideRequest, Decision } from './types';

export const CANTONS = [
  'ZH', 'BE', 'LU', 'UR', 'SZ', 'OW', 'NW', 'GL', 'ZG', 'FR', 'SO', 'BS', 'BL',
  'SH', 'AR', 'AI', 'SG', 'GR', 'AG', 'TG', 'TI', 'VD', 'VS', 'NE', 'GE', 'JU',
];

export const MOCK_BOOKLET: BookletRead = {
  booklet_id: 'upload_0001',
  entries: [
    {
      id: 'e1',
      vaccine: 'tbe',
      section_heading: 'Frühsommer-Meningoenzephalitis (FSME)',
      date: '2018-03-12',
      date_raw: '12.3.18',
      product: 'FSME vaccine (sticker)',
      lot: 'XX0000',
      expiry_raw: '09.2019',
      confidence: 0.93,
      unclear: false,
      unclear_reason: null,
      alternatives: [],
    },
    {
      id: 'e2',
      vaccine: 'tbe',
      section_heading: 'Frühsommer-Meningoenzephalitis (FSME)',
      date: null,
      date_raw: '4/1.19',
      product: 'FSME (handwritten)',
      lot: null,
      expiry_raw: null,
      confidence: 0.55,
      unclear: true,
      unclear_reason: 'Handwritten date can be read as 04.01.2019 or 04.11.2019',
      alternatives: ['2019-01-04', '2019-11-04'],
    },
  ],
};

export function getMockDecision(req: DecideRequest): Decision {
  const { patient, language } = req;
  const isFr = language === 'fr';
  const immuno = patient.immunodeficiency;

  const hzStatus =
    immuno === null || immuno === undefined
      ? 'info_missing'
      : immuno === 'none'
        ? 'due_later'
        : 'doctor_needed';

  const hzRecommendedValue =
    immuno === null || immuno === undefined
      ? 'needs_info'
      : immuno === 'none'
        ? 'due_later'
        : 'recommended';

  const hzPharmacyValue =
    immuno === null || immuno === undefined
      ? 'needs_info'
      : immuno === 'none'
        ? 'allowed'
        : 'doctor_needed';

  const hzCoverage2027Value =
    immuno === null || immuno === undefined
      ? 'needs_info'
      : immuno === 'none'
        ? 'not_covered'
        : 'covered_with_medical_order';

  return {
    decision_id: 'd_2026-12-05_0001',
    today: '2026-12-05',
    language,
    rules_version: 'datapack-2026-12-02 / engine 0.1.0',
    headline: isFr
      ? immuno == null
        ? 'Grippe : possible sur demande aujourd’hui (à charge du patient). Zona : une question décide.'
        : immuno === 'none'
          ? 'Grippe : possible sur demande. Zona : recommandé dès 65 ans (14.03.2036).'
          : 'Grippe : possible sur demande. Zona : recommandé, mais médecin requis (immunodéficience).'
      : immuno == null
        ? 'Grippe: kann auf Wunsch heute geimpft werden (Selbstzahler). Gürtelrose: eine Frage entscheidet.'
        : immuno === 'none'
          ? 'Grippe: auf Wunsch möglich. Gürtelrose: erst ab 65 empfohlen (14.03.2036).'
          : 'Grippe: auf Wunsch möglich. Gürtelrose: empfohlen, aber Arzt erforderlich (Immunschwäche).',
    question:
      immuno == null
        ? {
            field: 'immunodeficiency',
            text: isFr
              ? 'La personne souffre-t-elle d’une immunodéficience ou prend-elle des immunosuppresseurs ?'
              : 'Hat die Person eine Immunschwäche oder nimmt sie Medikamente, die das Immunsystem schwächen (z. B. Methotrexat, Biologika, Kortison)?',
            options: [
              { value: 'none', label: isFr ? 'Non' : 'Nein' },
              {
                value: 'moderate',
                label: isFr
                  ? 'Oui, modérée (p. ex. méthotrexate, biologiques)'
                  : 'Ja, z. B. Methotrexat niedrig dosiert, Biologika, rheumatoide Arthritis',
              },
              {
                value: 'severe',
                label: isFr
                  ? 'Oui, sévère (chimiothérapie, transplantation)'
                  : 'Ja, schwer (Chemotherapie, Transplantation, JAK-Hemmer)',
              },
            ],
            changes: [
              'herpes_zoster.recommended',
              'herpes_zoster.pharmacy',
              'herpes_zoster.coverage.from_2027_01_01',
            ],
          }
        : null,
    vaccines: [
      {
        vaccine: 'influenza',
        label: isFr ? 'Grippe (saisonnière)' : 'Grippe (saisonal)',
        status: 'due_now',
        recommended: {
          value: 'optional_on_request',
          rule_id: 'flu.rec.on_request',
          reason: isFr
            ? '55 ans sans facteur de risque : pas de recommandation complémentaire (<65 ans), mais possible sur demande.'
            : '55 Jahre ohne Risikofaktor: nicht ergänzend empfohlen (ab 65), aber auf Wunsch möglich.',
          citations: [
            {
              doc_id: 'D01',
              title: 'Schweizerischer Impfplan 2026',
              version: 'Februar 2026',
              page: 25,
              section: '3.1 e',
              quote:
                'Die Grippeimpfung kann auch für alle Personen in Betracht gezogen werden, die ihr Risiko für eine Grippe aus privaten und / oder beruflichen Gründen vermindern möchten.',
              url: 'https://www.bag.admin.ch/de/schweizerischer-impfplan',
            },
          ],
        },
        pharmacy: {
          value: 'allowed',
          rule_id: `canton.${patient.canton}.influenza`,
          reason: isFr
            ? `${patient.canton} autorise la vaccination contre la grippe en pharmacie dès 16 ans.`
            : `${patient.canton} erlaubt die Grippeimpfung in der Apotheke ab 16 Jahren.`,
          citations: [
            {
              doc_id: 'T01',
              title: `Cantonal table (Rules ${patient.canton}|Influenza)`,
              version: 'frozen 02.12.2026',
              page: null,
              section: 'Rules',
              quote: 'Allowed',
              url: 'https://www.zh.ch/de/gesundheit/heilmittel-betriebe/arznei-betaeubungsmittel.html',
            },
          ],
        },
        coverage: {
          today: {
            value: 'not_covered',
            rule_id: 'okp.flu.indication',
            reason: isFr
              ? 'Sans âge ≥ 65 ans ou facteur de risque, l’AOS ne rembourse pas.'
              : 'Ohne Alter ab 65 oder Risikoindikation zahlt die OKP nicht.',
            citations: [
              {
                doc_id: 'D02',
                title: 'Referenzdokument Prophylaktische Impfungen',
                version: '1. Januar 2027',
                page: 6,
                section: '4.6',
                quote: 'Personen ab 65 Jahren',
                url: 'https://www.bag.admin.ch/de/prophylaktische-impfungen',
              },
            ],
          },
          from_2027_01_01: {
            value: 'not_covered',
            rule_id: 'okp.flu.indication',
            reason: isFr
              ? 'Mêmes indications dès le 01.01.2027 : pas de prise en charge sans facteur de risque.'
              : 'Gleiche Indikationen ab 1.1.2027: keine Kostenübernahme ohne Risikoindikation.',
            citations: [
              {
                doc_id: 'D02',
                title: 'Referenzdokument Prophylaktische Impfungen',
                version: '1. Januar 2027',
                page: 6,
                section: '4.6',
                quote: 'Personen ab 65 Jahren',
                url: 'https://www.bag.admin.ch/de/prophylaktische-impfungen',
              },
            ],
          },
        },
        next_due: null,
        calculation: [
          { step: 'Alter am 05.12.2026', value: '55 Jahre (geboren 14.03.1971)', rule_id: null },
          { step: 'Ergänzende Empfehlung ab', value: '65 Jahre: nicht erfüllt', rule_id: 'flu.rec.age65' },
          { step: 'Risikofaktor', value: 'keiner angegeben', rule_id: 'flu.rec.risk' },
          { step: 'Ergebnis', value: 'auf Wunsch, Selbstzahler', rule_id: 'flu.rec.on_request' },
        ],
      },
      {
        vaccine: 'herpes_zoster',
        label: isFr ? 'Zona (Herpes Zoster)' : 'Gürtelrose (Herpes Zoster)',
        status: hzStatus,
        recommended: {
          value: hzRecommendedValue,
          rule_id: 'hz.rec.age50_immunodeficiency',
          reason:
            immuno == null
              ? 'Mit 55 nur bei Immunschwäche empfohlen; ohne Immunschwäche ab 65 (14.03.2036).'
              : immuno === 'none'
                ? 'Ohne Immunschwäche erst ab 65 Jahren empfohlen (14.03.2036).'
                : 'Bei Immunschwäche ab 50 Jahren empfohlen.',
          citations: [
            {
              doc_id: 'D01',
              title: 'Schweizerischer Impfplan 2026',
              version: 'Februar 2026',
              page: 24,
              section: '3.1 d',
              quote:
                'Personen im Alter von ≥ 50 Jahren mit einer aktuellen oder zukünftigen (insbesondere zellulären) Immunschwäche',
              url: 'https://www.bag.admin.ch/de/schweizerischer-impfplan',
            },
          ],
        },
        pharmacy: {
          value: hzPharmacyValue,
          rule_id: `canton.${patient.canton}.general_conditions`,
          reason:
            immuno === 'none'
              ? `${patient.canton} erlaubt die Impfung in der Apotheke.`
              : `${patient.canton} schliesst Personen mit Immunschwäche aus: Arzt erforderlich.`,
          citations: [
            {
              doc_id: 'T01',
              title: `Cantonal table (Cantons ${patient.canton})`,
              version: 'frozen 02.12.2026',
              page: null,
              section: 'Cantons',
              quote: '(verbatim general conditions of the canton, loaded at runtime from the cantonal table)',
              url: 'https://www.zh.ch/de/gesundheit/heilmittel-betriebe/arznei-betaeubungsmittel.html',
            },
          ],
        },
        coverage: {
          today: {
            value: immuno === 'none' ? 'not_covered' : 'needs_info',
            rule_id: 'okp.hz.indication',
            reason:
              'Bezahlt nur bei Immunschwäche (ab 50), und vor 2027 nur bei ärztlicher Durchführung oder Anordnung.',
            citations: [
              {
                doc_id: 'D02',
                title: 'Referenzdokument Prophylaktische Impfungen',
                version: '1. Januar 2027',
                page: 19,
                section: '4.17',
                quote:
                  'Personen ab 50 Jahren mit einer aktuellen oder zukünftigen (insbesondere zellulären) Immunschwäche.',
                url: 'https://www.bag.admin.ch/de/prophylaktische-impfungen',
              },
            ],
          },
          from_2027_01_01: {
            value: hzCoverage2027Value,
            rule_id: 'okp.pharmacy.medical_order_list',
            reason:
              immuno === 'none'
                ? 'Ohne Immunschwäche nicht bezahlt.'
                : 'Mit Immunschwäche bezahlt, aber nur auf ärztliche Anordnung.',
            citations: [
              {
                doc_id: 'D03',
                title: 'Kommentar zu den Änderungen der KLV vom 9. Juni 2026',
                version: 'AS 2026 336',
                page: 3,
                section: '2.1',
                quote: 'Versicherte mit Immunschwäche',
                url: 'https://www.bag.admin.ch/de/prophylaktische-impfungen',
              },
            ],
          },
        },
        next_due: immuno === 'none' ? '2036-03-14' : null,
        calculation: [
          { step: 'Alter am 05.12.2026', value: '55 Jahre', rule_id: null },
          { step: 'Ab 65 (immunkompetent)', value: 'nicht erfüllt, erreicht am 14.03.2036', rule_id: 'hz.rec.age65' },
          {
            step: 'Ab 50 mit Immunschwäche',
            value: immuno == null ? 'Alter erfüllt, Immunschwäche unbekannt' : `Immunschwäche: ${immuno}`,
            rule_id: 'hz.rec.age50_immunodeficiency',
          },
        ],
      },
    ],
    coadministration: null,
    disclaimer: isFr
      ? 'Information générale issue de sources officielles. Le pharmacien ou la pharmacienne décide.'
      : 'Allgemeine Information aus offiziellen Quellen. Die Apothekerin oder der Apotheker entscheidet.',
  };
}
