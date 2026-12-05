"""Source registry and citations. Quotes are verbatim from public BAG documents (checked by tests/test_quotes.py
against the data pack copies when DATAPACK_DIR is set). Cantonal citations are filled at runtime from the table."""
import os
from dataclasses import dataclass, field
from functools import lru_cache

SOURCES = {
    "D01": {"title": "Schweizerischer Impfplan 2026", "publisher": "BAG / EKIF", "version": "Stand Februar 2026",
            "url": "https://www.bag.admin.ch/de/schweizerischer-impfplan",
            "file": "BAG_Schweizerischer_Impfplan_2026_DE.pdf"},
    "D02": {"title": "Referenzdokument Prophylaktische Impfungen (Art. 12a KLV)", "publisher": "BAG",
            "version": "vom 1. Januar 2027", "url": "https://www.bag.admin.ch/de/prophylaktische-impfungen",
            "file": "BAG_KLV_Art12a_Referenzdokument_Impfungen_2027-01-01.pdf"},
    "D03": {"title": "Kommentar zu den Änderungen der KLV vom 9. Juni 2026 (AS 2026 336)", "publisher": "BAG",
            "version": "publiziert 24.06.2026", "url": "https://www.bag.admin.ch/de/prophylaktische-impfungen",
            "file": "BAG_Kommentar_KLV_Aenderungen_2026-07-01_2027-01-01.pdf"},
    "D04": {"title": "Erlaubte Impfungen in der Apotheke nach Kantonen", "publisher": "pharmaSuisse",
            "version": "Stand 11.11.2026", "url": "https://pharmasuisse.org",
            "file": "pharmaSuisse_Erlaubte_Impfungen_Apotheke_Kantone_2026-11-11.pdf"},
    "D05": {"title": "Empfehlungen zur Impfung und Immunisierung gegen RSV, Update 2026 (BAG-Bulletin 2026)",
            "publisher": "BAG / EKIF", "version": "publiziert 29.09.2026",
            "url": "https://www.bag.admin.ch/de/bag-bulletin-2026-1-36",
            "file": "BAG_Bulletin_2026_RSV_Impfempfehlung.pdf"},
    "T01": {"title": "Kantonale Tabelle: Impfungen in Apotheken (26 Kantone x 8 Impfungen)",
            "publisher": "START Global, aus kantonalem Recht und pharmaSuisse", "version": "Stand 02.12.2026",
            "url": "", "file": "02_Cantonal_table.xlsx"},
}


@dataclass(frozen=True)
class Cite:
    doc_id: str
    page: int | None
    section: str | None
    quote: str
    url: str | None = None  # overrides the registry URL (cantonal sources)

    def to_json(self) -> dict:
        s = SOURCES[self.doc_id]
        return {"doc_id": self.doc_id, "title": s["title"], "version": s["version"], "page": self.page,
                "section": self.section, "quote": self.quote, "url": self.url or document_url(self.doc_id, self.page)}


@lru_cache(maxsize=1)
def _pack_urls() -> dict:
    """The original URL of each pack document, from the pack's own 04_Sources_metadata.xlsx (sheet Sources, column
    "Source URL"); read at runtime like the cantonal table. Empty without DATAPACK_DIR."""
    d = os.environ.get("DATAPACK_DIR")
    path = os.path.join(d or "", "04_Sources_metadata.xlsx")
    if not d or not os.path.exists(path):
        return {}
    from .canton import _read_xlsx  # late: canton is the xlsx reader
    try:
        rows = _read_xlsx(path)["Sources"]
        i_id, i_url = rows[0].index("ID"), rows[0].index("Source URL")
    except (KeyError, ValueError, IndexError):
        return {}
    return {r[i_id]: r[i_url] for r in rows[1:] if len(r) > i_url and r[i_url].startswith("https://")}


def document_url(doc_id: str, page: int | None = None) -> str:
    """The document itself (the pack's source row), opened at the cited page when it is a PDF; else the landing page."""
    url = _pack_urls().get(doc_id) or SOURCES[doc_id]["url"]
    if page and url.lower().endswith(".pdf"):
        url += f"#page={page}"
    return url


def c(doc, page, section, quote):
    return Cite(doc, page, section, quote)


# ---- Swiss vaccination plan 2026 (D01) ----
D01_FLU_65 = c("D01", 15, "1.5 c", "Die jährliche Impfung gegen saisonale Influenza wird Personen im Alter von ≥ 65 Jahre als ergänzende Impfung primär für den individuellen Schutz empfohlen.")
D01_FLU_WISH = c("D01", 25, "3.1 e", "Die Grippeimpfung kann auch für alle Personen in Betracht gezogen werden, die ihr Risiko für eine Grippe aus privaten und / oder beruflichen Gründen vermindern möchten.")
D01_FLU_PREG = c("D01", 25, "3.1 e", "Schwangere Frauen und Frauen, die in den letzten 4 Wochen entbunden haben")
D01_FLU_CHRONIC = c("D01", 25, "3.1 e", "mit einer oder mehreren der folgenden chronischen Erkrankungen")
D01_FLU_NURSING = c("D01", 25, "3.1 e", "Patientinnen und Patienten in Pflegeheimen und in Einrichtungen für Personen mit chronischen Erkrankungen")
D01_FLU_CONTACT = c("D01", 25, "3.1 e", "Tätigkeiten regelmässigen Kontakt haben mit")
D01_FLU_SEASON = c("D01", 25, "3.1 e", "Impfung jährlich wiederholen, vorzugsweise zwischen Mitte Oktober und dem Beginn der Grippewelle.")
D01_HZ_65 = c("D01", 15, "1.5 b", "Immunkompetente Personen ab dem Alter von 65 Jahren profitieren von der Impfung gegen Herpes Zoster")
D01_HZ_SCHEME = c("D01", 15, "1.5 b", "2 Dosen des adjuvantierten Subunit-Impfstoffs (Shingrix®) zu den Zeitpunkten 0 und 2 Monate.")
D01_HZ_50 = c("D01", 24, "3.1 d", "Personen im Alter von ≥ 50 Jahren mit einer aktuellen oder zukünftigen (insbesondere zellulären) Immunschwäche")
D01_HZ_18 = c("D01", 24, "3.1 d", "Personen im Alter von ≥ 18 Jahren, die derzeit an einer schweren Immunschwäche leiden")
D01_DT_ADULT = c("D01", 19, "Tabelle 2", "Mit 25 Jahren eine einmalige Impfdosis dTpa. Weitere dT-Auffrischimpfungen alle 20 Jahre bis zum Alter von 65 Jahren und danach alle 10 Jahre.")
D01_DT_NO_CATCHUP = c("D01", 19, "Tabelle 2", "Das Nachholen von in der Vergangenheit nicht erfolgten Auffrischimpfungen ist nicht erforderlich.")
D01_DT_65 = c("D01", 15, "1.5 a", "Wenn eine Impfdosis vor dem Alter von 65 Jahren verabreicht wurde, gilt ein Intervall von 20 Jahren bis zur nächsten Auffrischimpfung.")
D01_PCV_65 = c("D01", 15, "1.5 d", "Seit 2024 wird allen Personen im Alter von ≥ 65 Jahre eine einmalige Impfdosis mit einem zugelassenen und vergüteten konjugierten Pneumokokken-Impfstoff (PCV) als ergänzende Impfung empfohlen")
D01_PCV_PPV23 = c("D01", 16, "1.5 d", "Nur Polysaccharidimpfstoff (PPV23) bisher erhalten (vor ≥ 12 Monaten): 1 Dosis mit einem der höher valenten PCV.")
D01_COVID_65 = c("D01", 16, "1.5 e", "Die Impfung gegen Covid-19 wird jährlich im Herbst / Winter (idealerweise zwischen Mitte Oktober und Dezember) für alle Personen ab 65 Jahren als ergänzende Impfung empfohlen")
D01_COVID_6M = c("D01", 16, "1.5 e", "erfolgt frühestens sechs Monate nach der letzten Impfung gegen Covid-19 oder bestätigten Infektion mit SARS-CoV-2")
D01_COVID_RISK = c("D01", 29, "3.1 k", "Personen im Alter von ≥ 16 Jahren mit bestimmten Vorerkrankungen")
# risk persons from 16: the interval to the last dose or confirmed infection (Impfschemata Covid-19, D01 p30)
D01_COVID_RISK_6M = c("D01", 30, "3.1 k", "Minimalabstand von 6 Monaten zur letzten Impfung oder bestätigten Covid-19-Infektion")
D01_COVID_PREG = c("D01", 29, "3.1 k", "Schwangeren Frauen (2. oder 3. Trimester)")
D01_TBE_AREA = c("D01", 22, "3.1 a", "Die ganze Schweiz, mit Ausnahme des Kantons Tessin, gilt als FSME-Risikogebiet")
D01_TBE_WHO = c("D01", 22, "3.1 a", "die in einem Risikogebiet wohnen oder sich dort zeitweise aufhalten")
D01_TBE_NONE = c("D01", 22, "3.1 a", "Eine Impfung erübrigt sich für Personen, welche kein Expositionsrisiko haben.")
D01_MEN_RISK = c("D01", 25, "3.1 f", "werden ab dem Alter von 2 Monaten für Personen mit medizinischen Risikofaktoren einer invasiven Erkrankung (IME) oder mit einem erhöhten Expositionsrisiko empfohlen")
D01_MEN_TEEN = c("D01", 6, "Tabelle 1", "bei Jugendlichen bis zum 20. Geburtstag empfohlen")

D01_COADMIN = c("D01", 43, "Abstände", "Bei inaktivierten Impfstoffen oder sequentieller Gabe von inaktivierten und Lebendimpfstoffen ist ein solcher Abstand nicht nötig")
D01_RSV_FRAIL = c("D05", 9, "Tabelle 3", "Gebrechliche Personen und Personen, die in Pflegeheimen oder anderen Langzeit-Pflegeeinrichtungen leben")
D01_PERT_PREG = c("D01", 26, "3.1 g", "sie kann aber bis 14 Tage vor Geburtstermin nachgeholt werden")
D01_TBE_BOOST = c("D01", 22, "3.1 a", "Eine Auffrischimpfung wird alle 10 Jahre empfohlen.")
D01_TBE_SCHEME = c("D01", 22, "3.1 a", "3 Dosen zu den Zeitpunkten 0, 1 und 6 – 12 Monate")
D02_PCV_EXTRA = c("D02", 10, "4.8", "seit dem 01.01.2023 bis 31.12.2025 mit einem 13-")
D02_RSV_PREG = c("D02", 21, "4.20", "bis und mit 36 0/7 Schwangerschaftswochen zur")
D02_PAYERS = c("D02", 2, "2", "Bei beruflichen und reisemedizinischen Indikationen erfolgt keine Kostenübernahme durch die OKP.")

# ---- KLV Art. 12a reference document, 1 Jan 2027 (D02) ----
# D02 is the version of 1 Jan 2027; the version in force on the case date is that of 1 Jul 2026. For the eight
# vaccines the indications did not change on 1 Jan 2027 (D03 2.2 HPV and 2.1 pharmacists are the only changes dated
# then), so D02 stands in for it and every coverage verdict for today names the version it stands in for.
D02_VERSION = c("D02", 1, None, "Die Version vom 1. Januar 2027 ersetzt die Version vom 1. Juli 2026.")
D03_2027_ONLY_HPV = c("D03", 4, "2.2", "Diese Änderungen treten am 1. Januar 2027 in Kraft und werden im «Referenzdokument Prophylaktische Impfungen» in der Version vom 1. Januar 2027 ersichtlich sein.")
# the franchise exemption and the co-payment named in the okp_pharmacy reason
D02_FRANCHISE = c("D02", 2, "2", "Seit dem 1. Januar 2026 sind die Impfungen nach Artikel 12a KLV und die dazugehörige Beratung von der Franchise befreit.")
D02_COPAY = c("D02", 2, "2", "Der Selbstbehalt für die Versicherten bleibt unverändert.")
D02_PRINCIPLE = c("D02", 2, "2", "Es erfolgt keine Kostenübernahme für andere Impfungen oder Impfindikationen ausserhalb der Regelung von Artikel 12a KLV.")
D02_BINDING = c("D02", 2, "1", "Das Referenzdokument beantwortet einzig jene Fragen verbindlich, zu deren Beantwortung Artikel 12a KLV darauf verweist")
D02_AGE_DEF = c("D02", 3, "3", "ab dem 65. Geburtstag")
D02_DT_25_64 = c("D02", 4, "4.1", "Alter 25–64 Jahre: Auffrischimpfung 1 Dosis alle 20 Jahre (nach letzter Dosis)")
D02_DT_16_24 = c("D02", 4, "4.1", "Alter 16–24 Jahre: Auffrischimpfung 1 Dosis alle 10 Jahre (nach letzter Dosis)")
D02_DT_65 = c("D02", 4, "4.1", "Personen ab 65 Jahren: Auffrischimpfung 1 Dosis alle 10 Jahre (nach letzter Dosis)")
D02_DT_IMMUNO = c("D02", 4, "4.1", "Alter 25–64 Jahre mit Immundefizienz:")
D02_DT_INJURY = c("D02", 4, "4.1", "Tetanus-Prophylaxe bei Verletzungen:")
D02_PERT_PREG = c("D02", 5, "4.2", "1 Dosis in jeder Schwangerschaft")
D02_PERT_25 = c("D02", 5, "4.2", "Alter 25 Jahre: Auffrischimpfung 1 Dosis")
D02_FLU_65 = c("D02", 6, "4.6", "1 Dosis jährlich zur Abdeckung der Grippesaison")
D02_FLU_RISK = c("D02", 7, "4.6", "Personen ab 6 Monaten aufgrund einer der folgenden")
D02_FLU_PREG = c("D02", 7, "4.6", "Schwangere Personen und Personen, die in den letzten 4 Wochen entbunden haben")
D02_FLU_NURSING = c("D02", 7, "4.6", "Bewohnende und Patientinnen und Patienten in Pflegeheimen")
D02_PCV_65 = c("D02", 10, "4.8", "Einmalig 1 Dosis eines möglichst hochvalenten konjugierten PCV")
D02_PCV_RISK = c("D02", 10, "4.8", "Kostenübernahme der Impfung bei Personen mit einem erhöhten Risiko nur bei Kindern bis 5 Jahre sowie bei Personen ab 18 Jahren.")
D02_MEN_TEEN = c("D02", 12, "4.9", "Jugendliche 11-19 Jahre 1 Dosis")
D02_MEN_RISK = c("D02", 12, "4.9", "danach Auffrischung alle 5 Jahre bei fortbestehendem Risiko")
D02_TBE = c("D02", 14, "4.11", "Als FSME-Risikogebiet gilt die ganze Schweiz mit Ausnahme des Kantons Tessin.")
D02_TBE_BOOST = c("D02", 14, "4.11", "danach Auffrischimpfung alle 10 Jahre")
D02_COVID_65 = c("D02", 17, "4.16", "Personen ab 65 Jahren 1 Dosis im Herbst/Winter")
D02_COVID_RISK = c("D02", 17, "4.16", "Personen ab 16 Jahren aufgrund einer der folgenden Indikationen:")
D02_COVID_PREG = c("D02", 17, "4.16", "1 Dosis in jeder Schwangerschaft ab dem 2. Trimenon")
D02_HZ_LIMIT = c("D02", 19, "4.17", "Kostenübernahme nur bei Verwendung des adjuvantierten Subunit-Impfstoffs")
D02_HZ_65 = c("D02", 19, "4.17", "Personen ab 65 Jahren 2 Dosen im Abstand von 2 Monaten")
D02_HZ_50 = c("D02", 19, "4.17", "Personen ab 50 Jahren mit einer aktuellen oder zukünftigen (insbesondere zellulären) Immunschwäche.")
D02_HZ_18 = c("D02", 19, "4.17", "Personen ab 18 Jahren, die derzeit an einer schweren Immunschwäche leiden")
D02_RSV_LIMIT = c("D02", 21, "4.20", "Keine Kostenübernahme der RSV-Impfung für erwachsene Personen - unabhängig vom Alter und von Risikofaktoren - ausser für schwangere Personen in der 32 0/7–36 0/7 Schwangerschaftswoche")

# ---- Commentary on the KLV changes (D03): pharmacists from 1 Jan 2027, Art. 4a para 1bis ----
D03_PHARMACY = c("D03", 3, "2.1", "von einzelnen Ausnahmen abgesehen bei Versicherten ab 16 Jahren ohne ärztliche Anordnung")
D03_IN_FORCE = c("D03", 4, "2.1", "Diese Änderung tritt per 1. Januar 2027 in Kraft.")
D03_CANTON = c("D03", 3, "2.1", "erteilen die Kantone den Apothekerinnen und Apothekern die Bewilligung zum Impfen und bezeichnen, welche Impfungen dies im jeweiligen Kanton betrifft.")
D03_EX_IMMUNO = c("D03", 3, "2.1", "Versicherte mit Immunschwäche")
T01_DOCTOR_CASES = Cite("T01", None, "National_2027!B5", "")
D03_EX_UNKNOWN = c("D03", 3, "2.1", "Versicherte mit unbekanntem Impfstatus")
D03_EX_PREG = c("D03", 4, "2.1", "Schwangerschaft: Schwangere sind in der Schweiz engmaschig ärztlich betreut.")
D03_EX_CATCHUP = c("D03", 4, "2.1", "Nachholimpfungen der Grundimmunisierung gegen Diphtherie, Tetanus und/oder Poliomyelitis")
D03_TETANUS_OK = c("D03", 4, "2.1", "Die Tetanus-Prophylaxe nach Verletzungen bei Personen mit vollständiger Grundimmunisierung kann ohne ärztliche Anordnung von Apothekerinnen und Apotheker zulasten OKP durchgeführt werden")

# ---- RSV bulletin (D05) ----
D05_75 = c("D05", 6, "Erwachsene", "1. Als ergänzende Impfung für alle Personen ab 75 Jahren.")
D05_65 = c("D05", 6, "Erwachsene", "2. Als Risikogruppenimpfung für Personen zwischen 65 und 74 Jahren mit einem hohen Risiko für eine schwere RSV-Erkrankung.")
D05_18 = c("D05", 6, "Erwachsene", "3. Als Risikogruppenimpfung für Patientinnen und Patienten im Alter von 18 bis 64 Jahren mit einem sehr hohen Risiko")
D05_ONE = c("D05", 6, "Erwachsene", "Eine einzelne Dosis mit einem zugelassenen Impfstoff gegen RSV, präferentiell vor oder zu Beginn einer RSV-Welle.")
D05_NOT_PAID = c("D05", 11, "Vergütung", "Per 2026 und bis auf weiteres nicht vergütet sind die RSV-Impfungen für nicht-schwangere Personen.")

# RSV in pregnancy and Table 3 (D05), tetanus Table 4 catch-up and Table 10 wound prophylaxis (D01)
D05_MAT_18 = c("D05", 4, "Schwangere", "Die EKIF und das BAG empfehlen die Impfung von Schwangeren ab 18 Jahren")
D05_MAT_MAB = c("D05", 4, "Schwangere", "sofern nicht vorgesehen ist, dass das Neugeborene mAB erhalten wird")
D05_MAT_14D = c("D05", 4, "Schwangere", "Die Impfung soll mindestens 14 Tage (idealerweise ≥5 Wochen) vor dem errechneten Geburtstermin verabreicht werden.")
D05_MAT_ONCE = c("D05", 4, "Schwangere", "In Fällen, in denen eine schwangere Frau bereits während einer früheren Schwangerschaft Abrysvo® erhalten hatte, soll daher keine erneute Dosis Abrysvo® verabreicht werden.")
D05_TABLE3 = c("D05", 10, "Tabelle 3", "Tabelle 3: Impfempfehlungen gegen RSV für Personen mit hohem und sehr hohem Risiko für schwere RSV-Erkrankungen.")
D01_DT_T4 = c("D01", 21, "Tabelle 4", "dT(pa)-IPV-Nachholimpfschemata für unvollständig geimpfte Erwachsenen oder bei unbekanntem Impfstatus")
D01_DOCUMENTED = c("D01", 45, "Serologische Schutzkorrelate", "Generell ist der nachgeführte Impfausweis mit den dokumentierten Impfungen ausreichend und gilt als Nachweis für Impfschutz.")
D01_DT_T4_SERO = c("D01", 21, "Tabelle 4, Fussnote 3", "Kontrolle der Tetanustoxin-Antikörper 4 Wochen nach der Impfung")
D01_DT_T4_25 = c("D01", 21, "Tabelle 4", "dTpa mit 25 Jahren")
D01_TET_T10 = c("D01", 42, "Tabelle 10", "Tetanus-Prophylaxe bei Verletzungen")
D01_TET_SHORT = c("D01", 42, "Tetanus-Prophylaxe", "wenn die letzte Impfung mehr als 5 Jahre zurückliegt (> 10 Jahre im Falle von sauberen, oberflächlichen Wunden)")
D01_TET_DOUBLE = c("D01", 42, "Tetanus-Prophylaxe", "Im Alter von 26 – 64 Jahren werden bei Verletzungen die Auffrischintervalle verdoppelt")
D01_TET_INCOMPLETE = c("D01", 42, "Tetanus-Prophylaxe", "Bei unvollständiger Impfung ist der Impfschutz")
D01_TET_SUVA = c("D01", 42, "Tetanus-Prophylaxe", "Die SUVA übernimmt die Kosten für eine dTpa -Impfung bei Erwachsenen, wenn eine post-expositionelle Tetanusimpfung nach einem Unfall indiziert ist")
D03_EX_POSTEXP = c("D03", 4, "2.1", "Postexpositionelle Impfung: Diese ist nach Kontakt mit einer ansteckenden Person in gewissen Fällen empfohlen.")

# Added after the clean-checkout reproduction: age at dose, the COVID heart criterion, seasonal one-dose rules,
# under-16 coverage, adolescent MenACWY window
D01_DT_AGE_AT_DOSE = c("D01", 14, "1.4 a", "Dabei bestimmt das Alter bei Verabreichung einer Auffrischimpfung das Intervall zur nächsten Impfung: wurde eine dT-Impfdosis im Alter von 16– 24 Jahren verabreicht, so wird die nächste Auffrischimpfung 10 Jahre später empfohlen")
D02_DT_CATCHUP = c("D02", 4, "4.1", "Nachholimpfungen für ungeimpfte, unvollständig oder verspätet geimpfte Personen oder bei unbekanntem Impfstatus")
D01_COVID_HF = c("D01", 29, "3.1 k", "Herzinsuffizienz: Dyspnoe funktionelle Klasse NYHA II–IV und NT-Pro BNP > 125 pg / ml oder Kardiomyopathie jeglicher Ursache")
D02_COVID_HF = c("D02", 17, "4.16", "Herzinsuffizienz mit Dyspnoe funktionelle Klasse NYHA II–IV und NT-Pro BNP > 125 pg/ml oder bei Kardiomyopathie jeglicher Ursache")
D02_COVID_SEASON = c("D02", 17, "4.16", "1 Dosis im Herbst/Winter")
D03_UNDER16 = c("D03", 3, "2.1", "Für die Kostenübernahme gilt das Mindestalter der Versicherten von 16 Jahren.")
D03_UNDER16_DOCTOR = c("D03", 3, "2.1", "Bei jüngeren Versicherten überprüfen Kinderärztinnen und Schulärzte im Rahmen der Vorsorgeuntersuchungen den Impfstatus und führen Impfungen durch.")
D01_MEN_1115 = c("D01", 14, "1.4 d", "allen Jugendlichen im Alter von 11– 15 Jahren als ergänzende Impfung empfohlen")
D01_MEN_CATCHUP = c("D01", 16, "2", "ggf. fehlende Impfung gegen Meningokokken B und ACWY (bis zum 5. bzw. bis zum 20. Geburtstag)")
D05_MAT_WINDOW = c("D05", 4, "Schwangere", "Abrysvo® soll allen Schwangeren zwischen der 32+0 und 36+0 SSW (Schwangerschaftswoche) angeboten und verabreicht werden, wenn der voraussichtliche Geburtstermin zwischen Anfang Oktober und Ende März liegt")
# contraindications for all vaccines and a severe acute illness (D01 p43, 5. Allgemeine Hinweise, c)
D01_CONTRA = c("D01", 43, "5 c", "Kontraindikationen für alle Impfungen: anaphylaktische Reaktion auf eine frühere Impfung oder einen Impfstoffbestandteil.")
D01_ACUTE = c("D01", 43, "5 c", "Bei einer schweren, akuten Erkrankung ist die Impfung zu verschieben.")
D01_TBE_AGE = c("D01", 22, "3.1 a", "Die Impfung wird allen Erwachsenen und Kindern im Allgemeinen neu bereits ab 3 Jahren empfohlen")
