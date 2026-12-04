"""Display text only. Nothing here changes a verdict: values, rule ids and citations are language-independent."""
from datetime import date

T = {
    # --- generic
    "need_age": ("Alter oder Geburtsdatum fehlt.", "L'âge ou la date de naissance manque.", "Age or date of birth is missing."),
    "under16": ("Unter 16: ausserhalb des Apothekenbereichs, Kinderarzt/Hausarzt.", "Moins de 16 ans : hors du champ de la pharmacie, pédiatre/médecin.", "Under 16: outside pharmacy scope, refer to a doctor."),
    # --- canton
    "table_missing": ("Kantonstabelle nicht geladen.", "Tableau cantonal non chargé.", "Cantonal table not loaded."),
    "canton_unknown": ("Kanton {canton} nicht in der Tabelle.", "Canton {canton} absent du tableau.", "Canton {canton} not in the table."),
    "canton_not_listed": ("{canton} führt diese Impfung nicht auf der Apothekenliste: Arzt nötig.", "{canton} ne liste pas ce vaccin pour la pharmacie : médecin nécessaire.", "{canton} does not list this vaccine for pharmacies: doctor needed."),
    "canton_min_age": ("{canton}: Apothekenimpfung erst ab {min_age} Jahren. {note}", "{canton} : vaccination en pharmacie dès {min_age} ans. {note}", "{canton}: pharmacy vaccination only from age {min_age}. {note}"),
    "canton_no_ipv": ("{canton} erlaubt kein Polio (IPV) in der Apotheke: dTpa ohne IPV verwenden oder Arzt.", "{canton} n'autorise pas la polio (IPV) en pharmacie : dTpa sans IPV ou médecin.", "{canton} does not allow polio (IPV) in pharmacies: use dTpa without IPV or refer."),
    "need_pregnancy_canton": ("{canton} schliesst Schwangere von der Apothekenimpfung aus: Schwangerschaft klären.", "{canton} exclut les femmes enceintes : clarifier la grossesse.", "{canton} excludes pregnancy from pharmacy vaccination: ask about pregnancy."),
    "canton_pregnancy": ("{canton}: keine Apothekenimpfung in der Schwangerschaft, Arzt nötig.", "{canton} : pas de vaccination en pharmacie pendant la grossesse, médecin nécessaire.", "{canton}: no pharmacy vaccination in pregnancy, doctor needed."),
    "canton_pregnancy_rx": ("{canton}: in der Schwangerschaft nur mit ärztlicher Verordnung.", "{canton} : pendant la grossesse seulement sur ordonnance médicale.", "{canton}: in pregnancy only with a doctor's prescription."),
    "need_immuno_canton": ("{canton} schliesst Immunschwäche aus: Immunstatus klären.", "{canton} exclut l'immunodéficience : clarifier.", "{canton} excludes immunodeficiency: ask about it."),
    "canton_immuno": ("{canton}: bei Immunschwäche keine Apothekenimpfung, Arzt nötig.", "{canton} : immunodéficience, pas en pharmacie, médecin nécessaire.", "{canton}: immunodeficiency, no pharmacy vaccination, doctor needed."),
    "canton_autoimmune": ("{canton}: bei Autoimmunkrankheit keine Apothekenimpfung, Arzt nötig.", "{canton} : maladie auto-immune, médecin nécessaire.", "{canton}: autoimmune disease, doctor needed."),
    "need_conditions_canton": ("{canton} erlaubt die Apothekenimpfung nur gesunden Personen: Vorerkrankungen klären.", "{canton} n'autorise la vaccination en pharmacie que pour les personnes en bonne santé : clarifier.", "{canton} allows pharmacy vaccination only for healthy persons: ask about conditions."),
    "canton_healthy_only": ("{canton} erlaubt die Apothekenimpfung nur gesunden Personen ohne besonderes Risiko: strengere Lesart, Arzt.", "{canton} limite la vaccination en pharmacie aux personnes sans risque particulier : lecture stricte, médecin.", "{canton} limits pharmacy vaccination to healthy persons without particular risk: stricter reading, refer."),
    "need_history_followup": ("{canton} erlaubt nur Folgedosen: frühere Dosis klären.", "{canton} n'autorise que les doses de suivi : clarifier les doses antérieures.", "{canton} allows follow-up doses only: check earlier doses."),
    "canton_followup_first": ("{canton}: nur Folgedosen in der Apotheke, die erste Dosis gibt der Arzt.", "{canton} : seulement les doses de suivi en pharmacie, la 1re dose par le médecin.", "{canton}: follow-up doses only; a doctor gives the first dose."),
    "canton_followup_ok": ("{canton}: Folgedosis, in der Apotheke erlaubt.", "{canton} : dose de suivi, autorisée en pharmacie.", "{canton}: follow-up dose, allowed in the pharmacy."),
    "canton_allowed": ("{canton} erlaubt diese Impfung in der Apotheke ab {min_age} Jahren.", "{canton} autorise ce vaccin en pharmacie dès {min_age} ans.", "{canton} allows this vaccine in pharmacies from age {min_age}."),
    # --- coverage
    "okp_need_info": ("Kostenübernahme hängt von einer fehlenden Angabe ab.", "La prise en charge dépend d'une information manquante.", "Coverage depends on a missing fact."),
    "okp_no_indication": ("Keine OKP-Indikation nach Art. 12a KLV: Selbstzahler.", "Pas d'indication LAMal selon l'art. 12a OPAS : à la charge du patient.", "No OKP indication under KLV Art. 12a: patient pays."),
    "okp_before_reform": ("Vor dem 1.1.2027 zahlt die OKP nur bei ärztlicher Durchführung oder Verordnung.", "Avant le 1.1.2027, l'AOS ne paie que sur prescription ou administration médicale.", "Before 1 Jan 2027 OKP pays only when a doctor gives or orders it."),
    "okp_medical_order_exc_immuno": ("Ab 2027 bezahlt, aber bei Immunschwäche nur auf ärztliche Anordnung.", "Dès 2027 remboursé, mais en cas d'immunodéficience seulement sur ordre médical.", "From 2027 covered, but with immunodeficiency only on a doctor's order."),
    "okp_medical_order_exc_pregnancy": ("Ab 2027 bezahlt, in der Schwangerschaft nur auf ärztliche Anordnung.", "Dès 2027 remboursé, pendant la grossesse seulement sur ordre médical.", "From 2027 covered, in pregnancy only on a doctor's order."),
    "okp_medical_order_exc_unknown_status": ("Ohne Impfausweis (unbekannter Status) nur auf ärztliche Anordnung.", "Sans carnet (statut inconnu) seulement sur ordre médical.", "Without a vaccination record (unknown status) only on a doctor's order."),
    "okp_medical_order_exc_catchup": ("Nachholen der Grundimmunisierung nur auf ärztliche Anordnung.", "Rattrapage de la primovaccination seulement sur ordre médical.", "Catch-up of basic immunisation only on a doctor's order."),
    "okp_need_immuno": ("Ab 2027: Apotheke darf abrechnen, ausser bei Immunschwäche: klären.", "Dès 2027 : facturable en pharmacie, sauf immunodéficience : clarifier.", "From 2027 billable by the pharmacy unless immunodeficient: ask."),
    "okp_under16": ("Unter 16 nur ärztlich.", "Moins de 16 ans : seulement par le médecin.", "Under 16: doctor only."),
    "okp_pharmacy": ("Ab 1.1.2027 von der OKP bezahlt, ohne ärztliche Anordnung in der Apotheke (franchisebefreit, Selbstbehalt bleibt).", "Dès le 1.1.2027 remboursé par l'AOS en pharmacie sans ordre médical (sans franchise, quote-part due).", "From 1 Jan 2027 paid by OKP in the pharmacy without a doctor's order (no deductible, co-payment applies)."),
    "okp_need_canton": ("Ab 2027 bezahlt, wenn der Kanton die Apothekenimpfung erlaubt: Kantonsfrage offen.", "Dès 2027 remboursé si le canton l'autorise : question cantonale ouverte.", "From 2027 covered if the canton allows it: canton question open."),
    "okp_canton_doctor": ("Bezahlt, aber der Kanton erlaubt es nicht in der Apotheke: über den Arzt.", "Remboursé, mais le canton ne l'autorise pas en pharmacie : via le médecin.", "Covered, but the canton does not allow it in pharmacies: via a doctor."),
    "okp_from_birthday": ("Ab dem 65. Geburtstag ({date}) bezahlt.", "Remboursé dès le 65e anniversaire ({date}).", "Covered from the 65th birthday ({date})."),
    "okp_rsv_window_passed": ("Am 1.1.2027 ist die Woche 36+0 überschritten: dann nicht mehr bezahlt.", "Au 1.1.2027, la 36e semaine sera dépassée : plus remboursé.", "By 1 Jan 2027 week 36+0 has passed: no longer covered."),
    "okp_rsv_adults": ("RSV-Impfung für Erwachsene wird nicht bezahlt (ausser Schwangere Woche 32 bis 36).", "Vaccin VRS adulte non remboursé (sauf grossesse sem. 32 à 36).", "Adult RSV vaccination is not paid (except pregnancy weeks 32 to 36)."),
    # --- influenza
    "flu_age65": ("Ab 65 jährlich empfohlen.", "Recommandé chaque année dès 65 ans.", "Recommended yearly from 65."),
    "flu_pregnant": ("In der Schwangerschaft empfohlen.", "Recommandé pendant la grossesse.", "Recommended in pregnancy."),
    "flu_chronic": ("Wegen chronischer Erkrankung oder Immunschwäche empfohlen.", "Recommandé en raison d'une maladie chronique ou d'une immunodéficience.", "Recommended because of a chronic condition or immunodeficiency."),
    "flu_nursing": ("Pflegeheim: empfohlen.", "EMS : recommandé.", "Nursing home: recommended."),
    "flu_contact": ("Empfohlen wegen regelmässigem Kontakt mit Risikopersonen oder Säuglingen.", "Recommandé (contact régulier avec personnes à risque ou nourrissons).", "Recommended (regular contact with risk persons or infants)."),
    "flu_on_request": ("Ohne Risikofaktor nicht speziell empfohlen, aber auf Wunsch möglich.", "Sans facteur de risque pas spécialement recommandé, mais possible sur demande.", "Without a risk factor not specifically recommended, but possible on request."),
    # --- covid
    "covid_age65": ("Ab 65 im Herbst/Winter empfohlen.", "Recommandé dès 65 ans en automne/hiver.", "Recommended from 65 in autumn/winter."),
    "covid_risk": ("Ab 16 mit Risikoerkrankung empfohlen.", "Recommandé dès 16 ans avec maladie à risque.", "Recommended from 16 with a risk condition."),
    "covid_pregnant": ("Schwangere im 2. oder 3. Trimester: empfohlen.", "Grossesse au 2e ou 3e trimestre : recommandé.", "Pregnancy, 2nd or 3rd trimester: recommended."),
    "need_pregnancy_week": ("Schwangerschaftswoche fehlt.", "Semaine de grossesse manquante.", "Pregnancy week missing."),
    "covid_need_risk": ("Unter 65 nur mit Risikoerkrankung empfohlen: klären.", "Avant 65 ans seulement avec maladie à risque : clarifier.", "Under 65 only with a risk condition: ask."),
    "covid_due_65": ("Ab dem 65. Geburtstag ({date}) empfohlen.", "Recommandé dès le 65e anniversaire ({date}).", "Recommended from the 65th birthday ({date})."),
    "covid_not_rec": ("Unter 65 ohne Risikoerkrankung nicht empfohlen.", "Pas recommandé avant 65 ans sans maladie à risque.", "Not recommended under 65 without a risk condition."),
    # --- tbe
    "tbe_need_ticino": ("Tessin ist kein FSME-Risikogebiet: hält sich die Person in Risikogebieten auf?", "Le Tessin n'est pas une zone à risque : séjours en zone à risque ?", "Ticino is not a TBE risk area: does the person stay in risk areas?"),
    "tbe_visits": ("Aufenthalt in Risikogebiet: empfohlen.", "Séjour en zone à risque : recommandé.", "Stays in a risk area: recommended."),
    "tbe_ticino_only": ("Nur im Tessin (kein Risikogebiet): nicht nötig.", "Seulement au Tessin (pas de zone à risque) : pas nécessaire.", "Only in Ticino (not a risk area): not needed."),
    "tbe_resident": ("{canton} liegt im FSME-Risikogebiet: empfohlen.", "{canton} est en zone à risque FSME : recommandé.", "{canton} is in the TBE risk area: recommended."),
    # --- zoster
    "hz_age65": ("Ab 65 empfohlen (2 Dosen, 0 und 2 Monate).", "Recommandé dès 65 ans (2 doses, 0 et 2 mois).", "Recommended from 65 (2 doses, 0 and 2 months)."),
    "hz_severe": ("Schwere Immunschwäche ab 18: empfohlen.", "Immunodéficience sévère dès 18 ans : recommandé.", "Severe immunodeficiency from 18: recommended."),
    "hz_age50": ("Ab 50 mit Immunschwäche empfohlen.", "Recommandé dès 50 ans en cas d'immunodéficience.", "Recommended from 50 with immunodeficiency."),
    "hz_need_immuno": ("Vor 65 nur bei Immunschwäche empfohlen: klären.", "Avant 65 ans seulement en cas d'immunodéficience : clarifier.", "Before 65 only with immunodeficiency: ask."),
    "hz_due_65": ("Ohne Immunschwäche ab dem 65. Geburtstag ({date}).", "Sans immunodéficience dès le 65e anniversaire ({date}).", "Without immunodeficiency from the 65th birthday ({date})."),
    # --- dtp
    "dtp_pregnancy": ("dTpa in jeder Schwangerschaft empfohlen (bis 14 Tage vor Termin).", "dTpa recommandé à chaque grossesse (jusqu'à 14 jours avant le terme).", "dTpa recommended in every pregnancy (up to 14 days before term)."),
    "dtp_need_last": ("Datum der letzten Tetanus-Impfung fehlt: Impfausweis?", "Date du dernier vaccin tétanos manquante : carnet ?", "Date of the last tetanus dose missing: vaccination record?"),
    "dtp_unknown_status": ("Keine dokumentierte Dosis: unbekannter Status, Nachholimpfung nach ärztlicher Beurteilung.", "Aucune dose documentée : statut inconnu, rattrapage après évaluation médicale.", "No documented dose: unknown status, catch-up after a medical assessment."),
    "dtp_catchup_doctor": ("Nachholen der Grundimmunisierung: Arzt.", "Rattrapage de la primovaccination : médecin.", "Catch-up of basic immunisation: doctor."),
    "dtp_due": ("Letzte Dosis {last}, Intervall {interval} Jahre: fällig seit {next}.", "Dernière dose {last}, intervalle {interval} ans : due depuis le {next}.", "Last dose {last}, interval {interval} years: due since {next}."),
    "dtp_due_later": ("Letzte Dosis {last}, Intervall {interval} Jahre: nächste am {next}.", "Dernière dose {last}, intervalle {interval} ans : prochaine le {next}.", "Last dose {last}, interval {interval} years: next on {next}."),
    # --- pneumococcal
    "pcv_done": ("Bereits PCV20/PCV21: keine weitere Dosis.", "Déjà PCV20/PCV21 : pas d'autre dose.", "Already PCV20/PCV21: no further dose."),
    "pcv_supplement": ("Nach PCV13/PCV15: einmalige Ergänzungsdosis ab {date}.", "Après PCV13/PCV15 : dose complémentaire unique dès le {date}.", "After PCV13/PCV15: one supplementary dose from {date}."),
    "pcv_after_ppv23": ("Nach PPV23: PCV frühestens 12 Monate später ({date}).", "Après PPV23 : PCV au plus tôt 12 mois après ({date}).", "After PPV23: PCV at least 12 months later ({date})."),
    "pcv_age65": ("Ab 65 einmalig 1 Dosis PCV empfohlen.", "Dès 65 ans, 1 dose unique de PCV recommandée.", "From 65 one single PCV dose recommended."),
    "pcv_risk": ("Risikoperson ab 18: 1 Dosis PCV empfohlen.", "Personne à risque dès 18 ans : 1 dose PCV recommandée.", "Risk person from 18: one PCV dose recommended."),
    "pcv_need_risk": ("Unter 65 nur bei Risikoerkrankung: klären.", "Avant 65 ans seulement avec maladie à risque : clarifier.", "Under 65 only with a risk condition: ask."),
    "pcv_not_rec": ("Unter 65 ohne Risiko nicht empfohlen.", "Pas recommandé avant 65 ans sans risque.", "Not recommended under 65 without risk."),
    # --- meningococcal
    "men_teen": ("11 bis 19 Jahre: MenACWY empfohlen (Nachholen bis zum 20. Geburtstag).", "11 à 19 ans : MenACWY recommandé (rattrapage jusqu'à 20 ans).", "Age 11 to 19: MenACWY recommended (catch-up until 20th birthday)."),
    "men_risk": ("Medizinisches Risiko (z. B. Asplenie, Komplementdefekt): empfohlen, Auffrischung alle 5 Jahre.", "Risque médical (p. ex. asplénie) : recommandé, rappel tous les 5 ans.", "Medical risk (e.g. asplenia): recommended, booster every 5 years."),
    "men_need_risk": ("Nur bei Risiko empfohlen: klären.", "Recommandé seulement en cas de risque : clarifier.", "Only recommended with a risk factor: ask."),
    "men_not_rec": ("Ohne Risiko nicht empfohlen (Reise/Beruf: empfohlen, aber nicht OKP).", "Sans risque pas recommandé (voyage/profession : recommandé mais non remboursé).", "Not recommended without risk (travel/work: recommended but not OKP)."),
    # --- rsv
    "rsv_need_maternal": ("Schwangerschaftswoche und Geburtstermin fehlen.", "Semaine de grossesse et terme manquants.", "Pregnancy week and due date missing."),
    "rsv_maternal": ("Woche {week}, Termin Oktober bis März: 1 Dosis für den Schutz des Neugeborenen (Alternative: Antikörper nach Geburt).", "Semaine {week}, terme octobre à mars : 1 dose pour protéger le nouveau-né (alternative : anticorps après la naissance).", "Week {week}, due Oct to Mar: one dose to protect the newborn (alternative: antibody after birth)."),
    "rsv_maternal_later": ("Woche {week}: ab Woche 32 empfohlen.", "Semaine {week} : recommandé dès la 32e semaine.", "Week {week}: recommended from week 32."),
    "rsv_maternal_window": ("Ausserhalb von Woche 32 bis 36 oder Termin nicht Oktober bis März.", "Hors semaines 32 à 36 ou terme hors octobre à mars.", "Outside weeks 32 to 36 or due date not October to March."),
    "rsv_done": ("Bereits geimpft: Schutz mindestens 3 Jahre.", "Déjà vacciné : protection d'au moins 3 ans.", "Already vaccinated: protection at least 3 years."),
    "rsv_age75": ("Ab 75 einmalig empfohlen.", "Recommandé une fois dès 75 ans.", "Recommended once from 75."),
    "rsv_65_high": ("65 bis 74 mit hohem Risiko (z. B. Pflegeheim, Herz/Lunge): empfohlen.", "65 à 74 ans à haut risque (p. ex. EMS) : recommandé.", "65 to 74 with high risk (e.g. nursing home): recommended."),
    "rsv_18_very_high": ("18 bis 64 mit sehr hohem Risiko: empfohlen.", "18 à 64 ans à très haut risque : recommandé.", "18 to 64 with very high risk: recommended."),
    "rsv_need_risk": ("Unter 75 nur mit (sehr) hohem Risiko: klären.", "Avant 75 ans seulement à (très) haut risque : clarifier.", "Under 75 only with (very) high risk: ask."),
    "rsv_not_rec": ("Nicht empfohlen (ab 75: {t75}).", "Pas recommandé (dès 75 ans : {t75}).", "Not recommended (from 75: {t75})."),
    # --- co-administration and disclaimer
    "coadmin_ok": ("Gleichzeitig möglich: zwischen inaktivierten Impfstoffen ist kein Abstand nötig (verschiedene Injektionsstellen).", "Possible le même jour : aucun intervalle nécessaire entre vaccins inactivés (sites d'injection différents).", "Can be given together: no interval needed between inactivated vaccines (separate sites)."),
    "disclaimer": ("Allgemeine Information aus offiziellen Quellen (Stand Datenpaket 02.12.2026). Die Apothekerin oder der Apotheker entscheidet.", "Information générale issue de sources officielles (état 02.12.2026). Le/la pharmacien·ne décide.", "General information from official sources (data frozen 2 Dec 2026). The pharmacist decides."),
}

LABELS = {
    "influenza": ("Grippe (saisonal)", "Grippe (saisonnière)", "Influenza"),
    "covid19": ("Covid-19", "Covid-19", "COVID-19"),
    "tbe": ("FSME (Zeckenenzephalitis)", "FSME (encéphalite à tiques)", "TBE (tick-borne encephalitis)"),
    "herpes_zoster": ("Gürtelrose (Herpes Zoster)", "Zona (herpès zoster)", "Shingles (herpes zoster)"),
    "dtp_booster": ("Diphtherie-Tetanus(-Pertussis) Auffrischung", "Rappel diphtérie-tétanos(-coqueluche)", "Diphtheria-tetanus(-pertussis) booster"),
    "pneumococcal": ("Pneumokokken", "Pneumocoques", "Pneumococcal"),
    "meningococcal_acwy": ("Meningokokken ACWY", "Méningocoques ACWY", "Meningococcal ACWY"),
    "rsv": ("RSV", "VRS", "RSV"),
}

CALC = {
    "age": ("Alter am 05.12.2026", "Âge au 05.12.2026", "Age on 5 Dec 2026"),
    "flu_basis": ("Grundlage", "Base", "Basis"),
    "flu_season": ("Saison 2026/27 schon geimpft?", "Déjà vacciné saison 2026/27 ?", "Already vaccinated in 2026/27 season?"),
    "covid_6m": ("Letzte Covid-Dosis, frühestens 6 Monate danach", "Dernière dose Covid, au plus tôt 6 mois après", "Last COVID dose, earliest 6 months later"),
    "tbe_doses": ("FSME-Dosen, letzte, nächste fällig", "Doses FSME, dernière, prochaine", "TBE doses, last, next due"),
    "hz_rule": ("65. Geburtstag, Immunstatus", "65e anniversaire, statut immunitaire", "65th birthday, immune status"),
    "hz_doses": ("Shingrix-Dosen, nächste", "Doses Shingrix, prochaine", "Shingrix doses, next"),
    "dtp_interval": ("Letzte Dosis, Alter damals, Intervall, nächste fällig", "Dernière dose, âge alors, intervalle, prochaine", "Last dose, age then, interval, next due"),
    "men_doses": ("MenACWY-Dosen (MenC zählt nicht)", "Doses MenACWY (MenC ne compte pas)", "MenACWY doses (MenC does not count)"),
}

QUESTIONS = {
    "immunodeficiency": (
        ("Hat die Person eine Immunschwäche oder nimmt sie Medikamente, die das Immunsystem schwächen?",
         "La personne a-t-elle une immunodéficience ou prend-elle des médicaments immunosuppresseurs ?",
         "Does the person have an immunodeficiency or take immunosuppressive medication?"),
        {"none": ("Nein", "Non", "No"),
         "moderate": ("Ja (z. B. Methotrexat niedrig dosiert, Biologika, HIV, Dialyse)", "Oui (p. ex. méthotrexate faible dose, biologiques, VIH, dialyse)", "Yes (e.g. low-dose methotrexate, biologics, HIV, dialysis)"),
         "severe": ("Ja, schwer (Chemotherapie, Transplantation, JAK-Hemmer)", "Oui, sévère (chimiothérapie, greffe, inhibiteurs JAK)", "Yes, severe (chemotherapy, transplant, JAK inhibitors)")}),
    "pregnant": (("Ist die Person schwanger?", "La personne est-elle enceinte ?", "Is the person pregnant?"),
                 {False: ("Nein", "Non", "No"), True: ("Ja", "Oui", "Yes")}),
    "conditions": (("Hat die Person eine dieser chronischen Erkrankungen?", "La personne a-t-elle l'une de ces maladies chroniques ?", "Does the person have one of these chronic conditions?"), None),
    "nursing_home_resident": (("Lebt die Person in einem Pflegeheim?", "La personne vit-elle en EMS ?", "Does the person live in a nursing home?"),
                              {False: ("Nein", "Non", "No"), True: ("Ja", "Oui", "Yes")}),
    "vaccination_record_available": (("Liegt ein Impfausweis vor?", "Le carnet de vaccination est-il disponible ?", "Is a vaccination record available?"),
                                     {True: ("Ja", "Oui", "Yes"), False: ("Nein (Status unbekannt)", "Non (statut inconnu)", "No (status unknown)")}),
    "stays_in_tbe_area": (("Hält sich die Person zeitweise ausserhalb des Tessins in FSME-Gebieten auf?", "La personne séjourne-t-elle hors du Tessin en zone FSME ?", "Does the person stay in TBE areas outside Ticino?"),
                          {True: ("Ja", "Oui", "Yes"), False: ("Nein", "Non", "No")}),
    "contact_with_risk_persons": (("Regelmässiger Kontakt mit Risikopersonen oder Säuglingen unter 6 Monaten?", "Contact régulier avec personnes à risque ou nourrissons de moins de 6 mois ?", "Regular contact with risk persons or infants under 6 months?"),
                                  {True: ("Ja", "Oui", "Yes"), False: ("Nein", "Non", "No")}),
    "pregnancy_week": (("In welcher Schwangerschaftswoche?", "À quelle semaine de grossesse ?", "Which week of pregnancy?"), None),
}

LANG_IX = {"de": 0, "fr": 1, "en": 2, "it": 0}


def fmt_date(d, lang):
    if isinstance(d, date):
        return d.strftime("%d.%m.%Y") if lang in ("de", "fr", "it") else d.isoformat()
    return d


def text(key: str, lang: str, params: dict | None = None) -> str:
    tpl = T.get(key)
    if tpl is None:
        return key
    s = tpl[LANG_IX.get(lang, 0)]
    p = {k: fmt_date(v, lang) for k, v in (params or {}).items()}
    try:
        return s.format(**p).strip()
    except (KeyError, IndexError):
        return s
