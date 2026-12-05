"""Display text only. Nothing here changes a verdict: values, rule ids and citations are language-independent."""
from datetime import date

T = {
    # --- generic
    "need_age": ("Alter oder Geburtsdatum fehlt.", "L'âge ou la date de naissance manque.", "Age or date of birth is missing."),
    "under16": ("Unter 16: Kinderärztin oder Schularzt prüfen den Impfstatus und impfen; dieses Werkzeug bewertet diese Impfung erst ab 16.", "Moins de 16 ans : le pédiatre ou le médecin scolaire vérifie le statut et vaccine ; cet outil n'évalue ce vaccin qu'à partir de 16 ans.", "Under 16: the paediatrician or school doctor checks the status and vaccinates; this tool assesses this vaccine from age 16 only."),
    # --- canton
    "table_missing": ("Kantonstabelle nicht geladen.", "Tableau cantonal non chargé.", "Cantonal table not loaded."),
    "canton_unknown": ("Kanton {canton} nicht in der Tabelle.", "Canton {canton} absent du tableau.", "Canton {canton} not in the table."),
    "canton_not_listed": ("{canton} führt diese Impfung nicht auf der Apothekenliste: Arzt nötig.", "{canton} ne liste pas ce vaccin pour la pharmacie : médecin nécessaire.", "{canton} does not list this vaccine for pharmacies: doctor needed."),
    "canton_min_age": ("{canton}: Apothekenimpfung erst ab {min_age} Jahren (kantonale Regel, Wortlaut in der Quelle).", "{canton} : vaccination en pharmacie dès {min_age} ans (règle cantonale, texte dans la source).", "{canton}: pharmacy vaccination only from age {min_age} (cantonal rule, wording in the source)."),
    "canton_no_ipv": ("{canton} erlaubt kein Polio (IPV) in der Apotheke: dTpa ohne IPV verwenden oder Arzt.", "{canton} n'autorise pas la polio (IPV) en pharmacie : dTpa sans IPV ou médecin.", "{canton} does not allow polio (IPV) in pharmacies: use dTpa without IPV or refer."),
    "need_pregnancy_canton": ("{canton} schliesst Schwangere von der Apothekenimpfung aus: Schwangerschaft klären.", "{canton} exclut les femmes enceintes : clarifier la grossesse.", "{canton} excludes pregnancy from pharmacy vaccination: ask about pregnancy."),
    "canton_pregnancy": ("{canton}: keine Apothekenimpfung in der Schwangerschaft, Arzt nötig.", "{canton} : pas de vaccination en pharmacie pendant la grossesse, médecin nécessaire.", "{canton}: no pharmacy vaccination in pregnancy, doctor needed."),
    "canton_pregnancy_rx": ("{canton}: in der Schwangerschaft nur mit ärztlicher Verordnung.", "{canton} : pendant la grossesse seulement sur ordonnance médicale.", "{canton}: in pregnancy only with a doctor's prescription."),
    "need_immuno_canton": ("{canton} schliesst Immunschwäche aus: Immunstatus klären.", "{canton} exclut l'immunodéficience : clarifier.", "{canton} excludes immunodeficiency: ask about it."),
    "canton_immuno": ("{canton}: bei Immunschwäche keine Apothekenimpfung, Arzt nötig.", "{canton} : immunodéficience, pas en pharmacie, médecin nécessaire.", "{canton}: immunodeficiency, no pharmacy vaccination, doctor needed."),
    "doctor_immuno": ("Bei Immunschwäche oder Immunsuppression legt die Ärztin oder der Arzt den Impfzeitpunkt fest.",
                      "En cas d'immunodéficience ou d'immunosuppression, le médecin fixe le moment de la vaccination.",
                      "With immunodeficiency or immunosuppression, a doctor sets the timing of vaccination."),
    "doctor_need_immuno": ("Immunschwäche oder Immunsuppression klären. Davon hängt die Apothekenimpfung ab.",
                           "Vérifier si la personne est immunodéficiente ou immunodéprimée avant de vacciner en pharmacie.",
                           "Check for immunodeficiency or immunosuppression before vaccinating at the pharmacy."),
    "ask_immuno_severity": ("Wie schwer ist die Immunschwäche?", "Quelle est la sévérité de l'immunodéficience?",
                            "How severe is the immunodeficiency?"),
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
    "tbe_need_series": ("Bisherige FSME-Dosen prüfen.", "Vérifier les doses déjà reçues contre la FSME.", "Check the previous TBE doses."),
    "flu_postpartum": ("Nach der Entbindung empfohlen.", "Recommandé après l’accouchement.", "Recommended after delivery."),
    "hz_need_risk": ("Risikogruppe für die Gürtelroseimpfung klären.", "Vérifier le groupe à risque pour la vaccination contre le zona.", "Check whether the patient belongs to a shingles vaccination risk group."),
    "hz_age50_risk": ("Ab 50 bei dieser Risikogruppe empfohlen.", "Recommandé dès 50 ans pour ce groupe à risque.", "Recommended from age 50 for this risk group."),
    "rsv_infant_antibody": ("Für das Neugeborene ist ein RSV-Antikörper vorgesehen.", "Un anticorps contre le VRS est prévu pour le nouveau-né.", "An RSV antibody is planned for the newborn."),
    "ask_gestation_conflict": ("Schwangerschaftswoche und Geburtstermin stimmen nicht überein. Wie lautet der bestätigte Geburtstermin?", "La semaine de grossesse et le terme ne concordent pas. Quel est le terme confirmé ?", "The pregnancy week and due date disagree. What is the confirmed due date?"),
    "need_gestation_conflict": ("Schwangerschaftswoche und Geburtstermin klären.", "Vérifier la semaine de grossesse et le terme.", "Check the pregnancy week and due date."),
    "ask_infection_date": ("Wann war die letzte bestätigte Covid-Infektion?", "Quand a eu lieu la dernière infection Covid confirmée ?", "When was the last confirmed COVID infection?"),
    "need_infection_date": ("Datum der Covid-19-Infektion klären.", "Vérifier la date de l’infection Covid-19.", "Check the COVID-19 infection date."),
    "ask_history_date": ("Wie lautet das bestätigte Impfdatum?", "Quelle est la date de vaccination confirmée ?", "What is the confirmed dose date?"),
    "need_history_date": ("Impfdatum klären.", "Vérifier la date de vaccination.", "Check the dose date."),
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
    # appended to the COVID recommendation (D01 p16 and p30: six months after the last dose or confirmed infection)
    "covid_inf_sets": ("Die bestätigte Covid-19-Infektion ({infection}) bestimmt den Mindestabstand von 6 Monaten: nächste Dosis ab {next}.",
                       "L'infection Covid-19 confirmée ({infection}) fixe l'intervalle minimal de 6 mois : prochaine dose dès le {next}.",
                       "The confirmed COVID-19 infection ({infection}) sets the 6-month minimum interval: next dose from {next}."),
    "covid_inf_day_unknown": ("Tag der Infektion unbekannt: gerechnet ab dem letzten Tag des Monats.",
                              "Jour de l'infection inconnu : calcul à partir du dernier jour du mois.",
                              "Day of the infection unknown: counted from the last day of the month."),
    "covid_inf_unknown": ("Frühestens 6 Monate nach einer bestätigten Covid-19-Infektion.",
                          "Au plus tôt 6 mois après une infection Covid-19 confirmée.",
                          "At the earliest 6 months after a confirmed COVID-19 infection."),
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
    "dtp_pregnancy": ("Eine dTpa-Dosis pro Schwangerschaft ab 13+0, möglichst bis Woche 26. Nachholen bis 14 Tage vor dem Geburtstermin.",
                      "Une dose de dTpa par grossesse dès 13+0, de préférence jusqu'à la semaine 26. Rattrapage jusqu'à 14 jours avant le terme.",
                      "One dTpa dose per pregnancy from 13+0, ideally through week 26. Catch-up until 14 days before the due date."),
    "dtp_pregnancy_early": ("dTpa ab 13+0 empfohlen. Nächster Impftermin ab {next}.",
                            "dTpa recommandé dès 13+0. Vaccination à partir du {next}.",
                            "dTpa is recommended from 13+0. Next vaccination from {next}."),
    "dtp_pregnancy_done": ("Pertussisimpfung in dieser Schwangerschaft erfolgt. Keine weitere dTpa-Dosis fällig.",
                            "Vaccin contre la coqueluche reçu pendant cette grossesse. Aucune autre dose de dTpa due.",
                            "Pertussis vaccine already received in this pregnancy. No further dTpa dose is due."),
    "dtp_need_last": ("Datum der letzten Tetanusimpfung im Impfausweis prüfen.",
                      "Vérifier la date du dernier vaccin contre le tétanos dans le carnet.",
                      "Check the vaccination record for the date of the last tetanus dose."),
    "dtp_unknown_status": ("Keine dokumentierte Dosis: unbekannter Status, Nachholimpfung nach ärztlicher Beurteilung.", "Aucune dose documentée : statut inconnu, rattrapage après évaluation médicale.", "No documented dose: unknown status, catch-up after a medical assessment."),
    "dtp_catchup_doctor": ("Nachholen der Grundimmunisierung: Arzt.", "Rattrapage de la primovaccination : médecin.", "Catch-up of basic immunisation: doctor."),
    "dtp_due": ("Letzte Dosis {last}, Intervall {interval} Jahre: fällig seit {next}.", "Dernière dose {last}, intervalle {interval} ans : due depuis le {next}.", "Last dose {last}, interval {interval} years: due since {next}."),
    "dtp_due_later": ("Letzte Dosis {last}: nächste Auffrischung am {next}.", "Dernière dose {last} : prochain rappel le {next}.", "Last dose {last}: next booster on {next}."),
    # --- pneumococcal
    "pcv_done": ("Bereits PCV20/PCV21: keine weitere Dosis.", "Déjà PCV20/PCV21 : pas d'autre dose.", "Already PCV20/PCV21: no further dose."),
    "pcv_supplement": ("Nach PCV13/PCV15: einmalige Ergänzungsdosis ab {date}.", "Après PCV13/PCV15 : dose complémentaire unique dès le {date}.", "After PCV13/PCV15: one supplementary dose from {date}."),
    "pcv_after_ppv23": ("Nach PPV23: PCV frühestens 12 Monate später ({date}).", "Après PPV23 : PCV au plus tôt 12 mois après ({date}).", "After PPV23: PCV at least 12 months later ({date})."),
    "pcv_age65": ("Ab 65 einmalig 1 Dosis PCV empfohlen.", "Dès 65 ans, 1 dose unique de PCV recommandée.", "From 65 one single PCV dose recommended."),
    "pcv_risk": ("Risikoperson ab 18: 1 Dosis PCV empfohlen.", "Personne à risque dès 18 ans : 1 dose PCV recommandée.", "Risk person from 18: one PCV dose recommended."),
    "pcv_need_risk": ("Unter 65 nur bei Risikoerkrankung: klären.", "Avant 65 ans seulement avec maladie à risque : clarifier.", "Under 65 only with a risk condition: ask."),
    "pcv_not_rec": ("Ohne Risiko erst ab 65 empfohlen ({date}).", "Sans risque recommandé seulement dès 65 ans ({date}).", "Without risk recommended only from 65 ({date})."),
    # --- meningococcal
    "men_teen": ("11 bis 19 Jahre: MenACWY empfohlen (Nachholen bis zum 20. Geburtstag).", "11 à 19 ans : MenACWY recommandé (rattrapage jusqu'à 20 ans).", "Age 11 to 19: MenACWY recommended (catch-up until 20th birthday)."),
    "men_risk": ("Medizinisches Risiko (z. B. Asplenie, Komplementdefekt): empfohlen, Auffrischung alle 5 Jahre.", "Risque médical (p. ex. asplénie) : recommandé, rappel tous les 5 ans.", "Medical risk (e.g. asplenia): recommended, booster every 5 years."),
    "men_need_risk": ("Nur bei Risiko empfohlen: klären.", "Recommandé seulement en cas de risque : clarifier.", "Only recommended with a risk factor: ask."),
    "men_teen_done": ("MenACWY ab dem 11. Geburtstag schon erhalten: die eine Jugenddosis ist gegeben, ohne Risiko keine weitere.",
                      "MenACWY déjà reçu dès 11 ans : la dose de l'adolescence est faite, pas d'autre dose sans risque.",
                      "MenACWY already given from age 11: the one adolescent dose is done, no further dose without a risk."),
    "men_not_rec": ("Ohne Risiko nicht empfohlen (Reise/Beruf: empfohlen, aber nicht OKP).", "Sans risque pas recommandé (voyage/profession : recommandé mais non remboursé).", "Not recommended without risk (travel/work: recommended but not OKP)."),
    # --- rsv
    "rsv_need_maternal": ("Schwangerschaftswoche und Geburtstermin fehlen.", "Semaine de grossesse et terme manquants.", "Pregnancy week and due date missing."),
    "rsv_maternal": ("Woche {week}, Termin Oktober bis März: 1 Dosis Abrysvo, mind. 14 Tage vor Termin, sofern das Neugeborene nicht den Antikörper erhalten soll (gleichwertige Alternative).", "Semaine {week}, terme octobre à mars : 1 dose d'Abrysvo, au moins 14 jours avant le terme, sauf si le nouveau-né doit recevoir l'anticorps (alternative équivalente).", "Week {week}, due Oct to Mar: one Abrysvo dose at least 14 days before term, unless the newborn is to get the antibody (equivalent alternative)."),
    "rsv_maternal_later": ("Woche {week}: ab Woche 32+0 empfohlen ({date}).", "Semaine {week} : recommandé dès 32+0 ({date}).", "Week {week}: recommended from week 32+0 ({date})."),
    "rsv_maternal_window": ("Ausserhalb von Woche 32+0 bis 36+0, weniger als 14 Tage vor Termin oder Termin nicht Oktober bis März.", "Hors semaines 32+0 à 36+0, moins de 14 jours avant le terme ou terme hors octobre à mars.", "Outside weeks 32+0 to 36+0, under 14 days before term, or due date not October to March."),
    "rsv_done": ("Bereits geimpft: Schutz mindestens 3 Jahre.", "Déjà vacciné : protection d'au moins 3 ans.", "Already vaccinated: protection at least 3 years."),
    "rsv_age75": ("Ab 75 einmalig empfohlen.", "Recommandé une fois dès 75 ans.", "Recommended once from 75."),
    "rsv_65_high": ("65 bis 74 mit hohem Risiko (z. B. Pflegeheim, Herz/Lunge): empfohlen.", "65 à 74 ans à haut risque (p. ex. EMS) : recommandé.", "65 to 74 with high risk (e.g. nursing home): recommended."),
    "rsv_18_very_high": ("18 bis 64 mit sehr hohem Risiko: empfohlen.", "18 à 64 ans à très haut risque : recommandé.", "18 to 64 with very high risk: recommended."),
    "rsv_need_risk": ("Unter 75 nur mit (sehr) hohem Risiko: klären.", "Avant 75 ans seulement à (très) haut risque : clarifier.", "Under 75 only with (very) high risk: ask."),
    "rsv_not_rec": ("Ohne (sehr) hohes Risiko erst ab 75 empfohlen ({date}).", "Sans risque (très) élevé recommandé seulement dès 75 ans ({date}).", "Without (very) high risk recommended only from 75 ({date})."),
    # --- added with the Table 3 / Table 4 / Table 10 rules and the 1 Jan 2027 evaluation
    "need_birthdate": ("Geburtsdatum nötig: ein Geburtstag vor dem 1.1.2027 ändert die Antwort.", "Date de naissance nécessaire : un anniversaire avant le 1.1.2027 change la réponse.", "Birth date needed: a birthday before 1 Jan 2027 changes the answer."),
    "okp_need_birthdate": ("Ab 2027 abhängig vom Geburtsdatum (Geburtstag vor dem 1.1.2027?).", "Dès 2027 selon la date de naissance (anniversaire avant le 1.1.2027 ?).", "From 2027 depends on the birth date (birthday before 1 Jan 2027?)."),
    "canton_pregnancy_unclear": ("{canton} erlaubt die Apothekenimpfung nur gesunden Personen ohne besonderes Risiko; Schwangerschaft ist nicht geregelt: sichere Lesart, ärztliche Verordnung.", "{canton} limite la vaccination en pharmacie aux personnes sans risque particulier ; la grossesse n'est pas réglée : lecture prudente, ordonnance médicale.", "{canton} limits pharmacy vaccination to persons without particular risk and does not address pregnancy: safe reading, doctor's order."),
    "canton_allowed_side_effects": ("{canton} erlaubt diese Impfung in der Apotheke ab {min_age} Jahren, für Personen ohne besonderes Nebenwirkungsrisiko: Impf-Checkliste prüfen.", "{canton} autorise ce vaccin en pharmacie dès {min_age} ans pour les personnes sans risque particulier d'effets indésirables : vérifier la check-list.", "{canton} allows this vaccine in pharmacies from age {min_age} for persons without a particular risk of side effects: check the pre-vaccination checklist."),
    "okp_medical_order_exc_post_exposure": ("Nach Exposition nur auf ärztliche Anordnung.", "Après exposition seulement sur ordre médical.", "After exposure only on a doctor's order."),
    "okp_rsv_window": ("Bezahlt nur in Woche 32+0 bis 36+0 bei Termin Oktober bis März.", "Remboursé seulement semaines 32+0 à 36+0 avec terme d'octobre à mars.", "Covered only in weeks 32+0 to 36+0 with a due date October to March."),
    "flu_due_65": ("Ab dem 65. Geburtstag ({date}) empfohlen und bezahlt; vorher auf Wunsch möglich.", "Recommandé et remboursé dès le 65e anniversaire ({date}) ; avant, possible sur demande.", "Recommended and covered from the 65th birthday ({date}); before that, possible on request."),
    "hz_due_50": ("Mit Immunschwäche ab dem 50. Geburtstag ({date}).", "Avec immunodéficience dès le 50e anniversaire ({date}).", "With immunodeficiency from the 50th birthday ({date})."),
    "hz_from_50": ("Mit Immunschwäche erst ab 50 empfohlen ({date}).", "Avec immunodéficience recommandé seulement dès 50 ans ({date}).", "With immunodeficiency recommended only from 50 ({date})."),
    "hz_from_65": ("Ohne Immunschwäche erst ab 65 empfohlen ({date}).", "Sans immunodéficience recommandé seulement dès 65 ans ({date}).", "Without immunodeficiency recommended only from 65 ({date})."),
    "dtp_serology_doctor": ("Unbekannter Status: 1 Dosis dT(pa)-IPV, dann Tetanus-Antikörper nach 4 Wochen: ärztlich.", "Statut inconnu : 1 dose dT(pa)-IPV, puis anticorps antitétaniques après 4 semaines : par le médecin.", "Unknown status: one dT(pa)-IPV dose, then a tetanus antibody test after 4 weeks: via a doctor."),
    "dtp_need_basic": ("Grundimmunisierung (mind. 3 Tetanus-Dosen) vollständig? Davon hängt Auffrischung oder Nachholimpfung ab.", "Primovaccination (au moins 3 doses tétanos) complète ? Rappel ou rattrapage en dépend.", "Is the basic series (at least 3 tetanus doses) complete? Booster or catch-up depends on it."),
    "dtp_catchup": ("Grundimmunisierung unvollständig ({n} Dosen dokumentiert): Nachholimpfung mit dT-IPV nach Tabelle 4.", "Primovaccination incomplète ({n} doses documentées) : rattrapage dT-IPV selon le tableau 4.", "Basic series incomplete ({n} documented doses): catch-up with dT-IPV per Table 4."),
    "dtp_wound_incomplete": ("Verletzung ohne vollständige Grundimmunisierung: Arzt (eventuell Immunglobulin).", "Blessure sans primovaccination complète : médecin (éventuellement immunoglobulines).", "Wound without a complete basic series: doctor (immunoglobulin may be needed)."),
    "dtp_wound_due": ("Verletzung: letzte Dosis {last}, Schwelle {years} Jahre erreicht: Auffrischung jetzt (Tabelle 10).", "Blessure : dernière dose {last}, seuil de {years} ans atteint : rappel maintenant (tableau 10).", "Wound: last dose {last}, {years}-year threshold reached: booster now (Table 10)."),
    "dtp_need_count": ("16 bis 24 Jahre, letzte Dosis vor ≥ 10 Jahren: ab 6 Säuglingsdosen keine Dosis bis 25, bei 5 Dosen 1× dT. Anzahl Dosen?", "16 à 24 ans, dernière dose il y a ≥ 10 ans : dès 6 doses depuis la petite enfance aucune dose avant 25 ans, avec 5 doses 1× dT. Nombre de doses ?", "Age 16 to 24, last dose ≥ 10 years ago: with 6+ doses from infancy none until 25, with 5 doses one dT. How many doses?"),
    "pcv_due_65": ("Ab dem 65. Geburtstag ({date}) empfohlen.", "Recommandé dès le 65e anniversaire ({date}).", "Recommended from the 65th birthday ({date})."),
    "rsv_maternal_prior": ("Bereits in einer früheren Schwangerschaft geimpft: keine erneute Dosis, das Neugeborene erhält den Antikörper.", "Déjà vaccinée lors d'une grossesse précédente : pas de nouvelle dose, le nouveau-né reçoit l'anticorps.", "Vaccinated in an earlier pregnancy: no new dose; the newborn gets the antibody."),
    "rsv_maternal_under18": ("Maternale RSV-Impfung ab 18 Jahren.", "Vaccination VRS maternelle dès 18 ans.", "Maternal RSV vaccination from age 18."),
    "rsv_due_65_high": ("Mit hohem Risiko ab dem 65. Geburtstag ({date}) empfohlen.", "Recommandé dès le 65e anniversaire ({date}) en cas de haut risque.", "Recommended from the 65th birthday ({date}) with high risk."),
    "men_need_birthdate": ("Ob die frühere ACWY-Dosis ab dem 11. Geburtstag gegeben wurde, entscheidet: Geburtsdatum klären.", "La dose ACWY antérieure compte si elle a été donnée dès le 11e anniversaire : préciser la date de naissance.", "Whether the earlier ACWY dose was given from the 11th birthday decides: ask the birth date."),
    "rsv_due_75": ("Ab dem 75. Geburtstag ({date}) empfohlen.", "Recommandé dès le 75e anniversaire ({date}).", "Recommended from the 75th birthday ({date})."),
    # --- added after the clean-checkout reproduction
    "need_pregnancy_canton_assumed": ("{canton}: kantonale Bedingungen nicht geprüft, die Tabelle nimmt gesunde, nicht schwangere Personen an: Schwangerschaft klären.", "{canton} : conditions cantonales non vérifiées, le tableau suppose des personnes en bonne santé et non enceintes : clarifier la grossesse.", "{canton}: cantonal conditions not verified; the table assumes healthy, non-pregnant persons: ask about pregnancy."),
    "need_immuno_canton_assumed": ("{canton}: kantonale Bedingungen nicht geprüft, die Tabelle nimmt gesunde Personen an: Immunstatus klären.", "{canton} : conditions cantonales non vérifiées, le tableau suppose des personnes en bonne santé : clarifier l'immunité.", "{canton}: cantonal conditions not verified; the table assumes healthy persons: ask about immunodeficiency."),
    "need_conditions_canton_assumed": ("{canton}: kantonale Bedingungen nicht geprüft, die Tabelle nimmt gesunde Personen an: Vorerkrankungen klären.", "{canton} : conditions cantonales non vérifiées, le tableau suppose des personnes en bonne santé : clarifier les maladies.", "{canton}: cantonal conditions not verified; the table assumes healthy persons: ask about conditions."),
    "canton_assumed": ("{canton}: kantonale Bedingungen nicht geprüft; die Tabelle nimmt gesunde, nicht schwangere Personen an. Diese Person fällt nicht darunter: sichere Lesart, Arzt.", "{canton} : conditions cantonales non vérifiées ; le tableau suppose des personnes en bonne santé et non enceintes. Cette personne n'en fait pas partie : lecture prudente, médecin.", "{canton}: cantonal conditions not verified; the table assumes healthy, non-pregnant persons. This person is outside that: safe reading, doctor."),
    "okp_need_record": ("Ab 2027 in der Apotheke abrechenbar, ausser ohne Impfausweis (unbekannter Status): Impfausweis?", "Dès 2027 facturable en pharmacie, sauf sans carnet (statut inconnu) : carnet ?", "From 2027 billable by the pharmacy unless there is no vaccination record (unknown status): record?"),
    "okp_need_pregnancy": ("Ab 2027 in der Apotheke abrechenbar, ausser in der Schwangerschaft (dann ärztliche Anordnung): Schwangerschaft?", "Dès 2027 facturable en pharmacie, sauf grossesse (alors ordre médical) : grossesse ?", "From 2027 billable by the pharmacy except in pregnancy (then a doctor's order): pregnant?"),
    "okp_not_due": ("Jetzt ist keine Dosis fällig, also keine bezahlte Dosis; die nächste Dosis ab {next} ist gedeckt.", "Aucune dose n'est due maintenant, donc pas de dose remboursée ; la prochaine dès le {next} est prise en charge.", "No dose is due now, so a dose now is not a covered dose; the next one from {next} is covered."),
    "okp_not_due_infection": ("Jetzt ist keine Dosis fällig (6 Monate Abstand zur bestätigten Infektion), also keine bezahlte Dosis; die nächste Dosis ab {next} ist gedeckt.",
                              "Aucune dose n'est due maintenant (6 mois d'intervalle après l'infection confirmée), donc pas de dose remboursée ; la prochaine dès le {next} est prise en charge.",
                              "No dose is due now (6 months after the confirmed infection), so a dose now is not a covered dose; the next one from {next} is covered."),
    "okp_series_done": ("Impfschema abgeschlossen: eine weitere Dosis ist keine bezahlte Leistung.", "Schéma terminé : une dose de plus n'est pas remboursée.", "Schedule complete: a further dose is not a covered service."),
    "okp_flu_season_done": ("Diese Saison schon geimpft: bezahlt wird 1 Dosis pro Grippesaison.", "Déjà vacciné cette saison : 1 dose par saison grippale est remboursée.", "Already vaccinated this season: OKP pays one dose per flu season."),
    "okp_pharmacy_canton_note": ("Ab 1.1.2027 von der OKP bezahlt, ohne ärztliche Anordnung in der Apotheke. Die Kantonsangabe «Patient zahlt» ({canton}, {date}) stammt von vor dieser Bundesänderung.", "Dès le 1.1.2027 remboursé par l'AOS en pharmacie sans ordre médical. L'indication cantonale « payé par le patient » ({canton}, {date}) date d'avant ce changement fédéral.", "From 1 Jan 2027 paid by OKP in the pharmacy without a doctor's order. The cantonal note that the patient pays ({canton}, {date}) predates this federal change."),
    "covid_need_hf_criterion": ("Herzinsuffizienz zählt für Covid-19 nur mit NT-proBNP > 125 pg/ml oder Kardiomyopathie: klären.", "L'insuffisance cardiaque ne compte pour la Covid-19 qu'avec NT-proBNP > 125 pg/ml ou cardiomyopathie : à clarifier.", "Heart failure counts for COVID-19 only with NT-proBNP > 125 pg/mL or a cardiomyopathy: ask."),
    "covid_not_rec_hf": ("Herzinsuffizienz zählt für Covid-19 nur mit NT-proBNP > 125 pg/ml oder Kardiomyopathie: ohne dies unter 65 nicht empfohlen.", "L'insuffisance cardiaque ne compte pour la Covid-19 qu'avec NT-proBNP > 125 pg/ml ou cardiomyopathie : sinon pas recommandé avant 65 ans.", "Heart failure counts for COVID-19 only with NT-proBNP > 125 pg/mL or a cardiomyopathy: without it, not recommended under 65."),
    "covid_pregnant_later": ("Schwanger, 1. Trimester: ab dem 2. Trimester empfohlen.", "Enceinte, 1er trimestre : recommandé dès le 2e trimestre.", "Pregnant, first trimester: recommended from the second trimester."),
    "rsv_maternal_past": ("Woche {week}: nach 36+0, ausserhalb des Fensters 32+0 bis 36+0; das Neugeborene erhält den Antikörper.", "Semaine {week} : après 36+0, hors de la fenêtre 32+0 à 36+0 ; le nouveau-né reçoit l'anticorps.", "Week {week}: past 36+0, outside the 32+0 to 36+0 window; the newborn gets the antibody."),
    "rsv_need_due_date": ("Woche {week}: der Geburtstermin bestimmt den genauen Tag (Fenster 32+0 bis 36+0) und ob er von Oktober bis März liegt.", "Semaine {week} : le terme fixe le jour exact (fenêtre 32+0 à 36+0) et s'il tombe d'octobre à mars.", "Week {week}: the due date fixes the exact day (window 32+0 to 36+0) and whether it falls October to March."),
    "rsv_maternal_season": ("Termin {due} liegt nicht zwischen Oktober und März: nicht empfohlen.", "Terme {due} hors d'octobre à mars : pas recommandé.", "Due date {due} is not October to March: not recommended."),
    "dtp_need_birthdate": ("Das Alter bei der letzten Dosis ({last}) bestimmt das Intervall (10 oder 20 Jahre): Geburtsdatum nötig.", "L'âge lors de la dernière dose ({last}) fixe l'intervalle (10 ou 20 ans) : date de naissance nécessaire.", "The age at the last dose ({last}) sets the interval (10 or 20 years): birth date needed."),
    "dtp_due_young_dose": ("Letzte Dosis {last} vor dem 25. Altersjahr: die nächste folgt nach {interval} Jahren (das Alter bei der Dosis bestimmt das Intervall), fällig seit {next}.", "Dernière dose {last} avant 25 ans : la suivante vient {interval} ans après (l'âge à la dose fixe l'intervalle), due depuis le {next}.", "Last dose {last} given before age 25: the next follows {interval} years later (the age at the dose sets the interval), due since {next}."),
    "need_confirm_dose": ("Hängt von einem noch nicht bestätigten Eintrag im Impfausweis ab: Eintrag prüfen.", "Dépend d'une inscription du carnet pas encore confirmée : vérifier l'inscription.", "Depends on a booklet entry not yet confirmed: check the entry."),
    "confirm_dose_q": ("Stimmt dieser Eintrag im Impfausweis: {name}, {date}?", "Cette inscription du carnet est-elle correcte : {name}, {date} ?", "Is this booklet entry correct: {name}, {date}?"),
    "need_immuno_level": ("Hängt vom Grad der Immunschwäche ab (z. B. Methotrexat niedrig dosiert oder stark immunsuppressive Behandlung): Grad klären.", "Dépend du degré d'immunodéficience (p. ex. méthotrexate à faible dose ou traitement fortement immunosuppresseur) : clarifier le degré.", "Depends on how severe the immunodeficiency is (for example low-dose methotrexate or strongly immunosuppressive treatment): ask."),
    "need_pregnancy": ("Hängt von einer Schwangerschaft ab: Schwangerschaft klären.", "Dépend d'une éventuelle grossesse : clarifier.", "Depends on whether the person is pregnant: ask."),
    "dtp_need_immuno": ("Letzte Dosis {last}: bei Immunschwäche gilt ein kürzeres Intervall, das hier entscheidet: Immunstatus klären.", "Dernière dose {last} : en cas d'immunodéficience l'intervalle est plus court, et cela décide ici : clarifier.", "Last dose {last}: with immunodeficiency the interval is shorter, and that decides here: ask."),
    "rsv_need_pregnancy": ("18 bis 49: die RSV-Impfung in der Schwangerschaft (Woche 32 bis 36) ist die einzige, die die OKP bezahlt: Schwangerschaft klären.", "18 à 49 ans : le vaccin VRS pendant la grossesse (semaines 32 à 36) est le seul remboursé : clarifier la grossesse.", "Age 18 to 49: RSV vaccination in pregnancy (weeks 32 to 36) is the only one OKP pays: ask about pregnancy."),
    "men_teen_catchup": ("16 bis 19 Jahre ohne MenACWY ab 11: Nachholimpfung bis zum 20. Geburtstag.", "16 à 19 ans sans MenACWY depuis 11 ans : rattrapage jusqu'au 20e anniversaire.", "Age 16 to 19 without MenACWY since age 11: catch-up until the 20th birthday."),
    # --- counter questions (ask.py)
    "ask_nothing": ("In dieser Frage ist keine Impfung und keine Angabe zur Person erkennbar. Bitte Impfung, Alter und Kanton nennen.",
                    "Aucun vaccin ni aucune donnée sur la personne n'est reconnu dans cette question. Indiquez le vaccin, l'âge et le canton.",
                    "No vaccine and no fact about the person is recognised in this question. Please name the vaccine, the age and the canton."),
    "ask_out_of_scope": ("{names}: gehört nicht zu den acht Impfungen dieses Werkzeugs, dazu gibt es hier keine Antwort.",
                         "{names} : ne fait pas partie des huit vaccins de cet outil, pas de réponse ici.",
                         "{names}: not one of the eight vaccines this tool covers, so no answer here."),
    "ask_condition_detail": ("«{words}»: welche Angabe trifft zu? Es ändert die Antwort.",
                             "« {words} » : laquelle de ces précisions s'applique ? Elle change la réponse.",
                             "\"{words}\": which of these applies? It changes the answer."),
    "ask_injury_kind": ("«{words}»: saubere, geringfügige Wunde oder eine andere Wunde (tief, verschmutzt, Biss)? Es ändert die Antwort.",
                        "« {words} » : plaie propre et superficielle, ou autre plaie (profonde, souillée, morsure) ? Elle change la réponse.",
                        "\"{words}\": a clean minor wound, or any other wound (deep, dirty, a bite)? It changes the answer."),
    "need_injury_kind": ("Hängt von der Art der Wunde ab: sauber und geringfügig oder andere Wunde.",
                         "Dépend du type de plaie : propre et superficielle, ou autre plaie.",
                         "Depends on the kind of wound: clean and minor, or any other wound."),
    "injury_clean_minor": ("Saubere, geringfügige Wunde", "Plaie propre et superficielle", "Clean, minor wound"),
    "injury_other_wound": ("Andere Wunde (tief, verschmutzt, Biss)", "Autre plaie (profonde, souillée, morsure)",
                           "Other wound (deep, dirty, a bite)"),
    "option_none_of_these": ("Keine davon", "Aucune de ces précisions", "None of these"),
    "need_condition_detail": ("Hängt davon ab, welche Form der genannten Erkrankung vorliegt.",
                              "Dépend de la forme de la maladie mentionnée.",
                              "Depends on which form of the stated condition applies."),
    "ask_missing": ("Bitte noch angeben: {fields}.", "Merci d'indiquer encore : {fields}.", "Please add: {fields}."),
    "ask_exact_date": ("Genaues Datum der Dosis {year}? Es ändert die Antwort.", "Date exacte de la dose de {year} ? Elle change la réponse.", "Exact date of the {year} dose? It changes the answer."),
    "ask_birth_date": ("Genaues Geburtsdatum (Jahrgang {year})? Es ändert die Antwort.", "Date de naissance exacte (née en {year}) ? Elle change la réponse.", "Exact birth date (born {year})? It changes the answer."),
    "need_birth_date": ("Hängt vom genauen Geburtsdatum im Jahr ab.", "Dépend de la date de naissance exacte dans l'année.", "Depends on the exact birth date within the year."),
    "need_exact_date": ("Hängt vom genauen Datum der letzten Dosis ab.", "Dépend de la date exacte de la dernière dose.", "Depends on the exact date of the last dose."),
    "ans_today": ("Heute:", "Aujourd'hui :", "Today:"),
    "ans_2027": ("Ab 1.1.2027:", "Dès le 1.1.2027 :", "From 1 Jan 2027:"),
    "ans_question": ("Noch zu klären:", "À clarifier :", "Still to ask:"),
    # --- contraindications (D01 p43, 5 c)
    "contra_anaphylaxis": ("Anaphylaxie nach einer früheren Impfung oder auf einen Impfstoffbestandteil: Kontraindikation für alle Impfungen. Nicht in der Apotheke impfen, ärztlich abklären.",
                           "Anaphylaxie après une vaccination antérieure ou à un composant du vaccin : contre-indication pour tous les vaccins. Ne pas vacciner en pharmacie, faire évaluer par un médecin.",
                           "Anaphylaxis after an earlier vaccination or to a vaccine component: a contraindication for all vaccines. Do not vaccinate in the pharmacy; refer to a doctor."),
    "okp_contra_doctor": ("Bezahlt, aber wegen der Kontraindikation nur über den Arzt (ärztliche Anordnung).",
                          "Remboursé, mais en raison de la contre-indication seulement via le médecin (ordre médical).",
                          "Covered, but because of the contraindication only via a doctor (doctor's order)."),
    "contra_acute_illness": ("Schwere akute Erkrankung: Impfung verschieben und nach der Genesung impfen.",
                             "Maladie aiguë sévère : reporter la vaccination et vacciner après la guérison.",
                             "Severe acute illness: postpone the vaccination and give it after recovery."),
    "contra_acute_today": ("Heute nicht impfen: schwere akute Erkrankung.",
                           "Ne pas vacciner aujourd'hui : maladie aiguë sévère.",
                           "Do not vaccinate today: severe acute illness."),
    "contra_egg_note": ("Eiallergie: Kontraindikation ist nur eine anaphylaktische Reaktion auf eine frühere Impfung oder einen Impfstoffbestandteil; Bestandteile in der Fachinformation prüfen.",
                        "Allergie aux œufs : seule une réaction anaphylactique à une vaccination antérieure ou à un composant du vaccin est une contre-indication ; vérifier les composants dans l'information professionnelle.",
                        "Egg allergy: only an anaphylactic reaction to an earlier vaccination or to a vaccine component is a contraindication; check the components in the product information."),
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
    "covid_6m": ("Letzte Covid-Dosis: frühestens 6 Monate danach, in der nächsten Herbst/Winter-Saison", "Dernière dose Covid : au plus tôt 6 mois après, à la saison automne/hiver suivante", "Last COVID dose: at least 6 months later, in the next autumn/winter season"),
    "covid_6m_inf": ("Letzte Covid-Dosis und bestätigte Infektion: frühestens 6 Monate nach dem späteren Datum, in der nächsten Herbst/Winter-Saison",
                     "Dernière dose Covid et infection confirmée : au plus tôt 6 mois après la date la plus récente, à la saison automne/hiver suivante",
                     "Last COVID dose and confirmed infection: at least 6 months after the later date, in the next autumn/winter season"),
    "tbe_doses": ("FSME-Schema 0, 1 und 6–12 Monate, danach alle 10 Jahre", "Schéma FSME 0, 1 et 6–12 mois, puis tous les 10 ans",
                  "TBE schedule 0, 1 and 6–12 months, then every 10 years"),
    "hz_rule": ("65. Geburtstag, Immunstatus", "65e anniversaire, statut immunitaire", "65th birthday, immune status"),
    "hz_doses": ("Gürtelrose-Schema: 2 Dosen im Abstand von 2 Monaten", "Schéma zona : 2 doses à 2 mois d'intervalle",
                 "Shingles schedule: 2 doses 2 months apart"),
    "contra_anaphylaxis": ("Kontraindikation: Anaphylaxie nach einer früheren Impfung oder auf einen Impfstoffbestandteil",
                           "Contre-indication : anaphylaxie après une vaccination antérieure ou à un composant du vaccin",
                           "Contraindication: anaphylaxis after an earlier vaccination or to a vaccine component"),
    "contra_acute": ("Schwere akute Erkrankung: Impfung verschieben", "Maladie aiguë sévère : reporter la vaccination",
                     "Severe acute illness: postpone the vaccination"),
    "if_today": ("Falls heute geimpft: nächste Dosis", "Si vacciné aujourd'hui : prochaine dose", "If vaccinated today: next dose"),
    "dtp_interval": ("Letzte Dosis, Alter damals, Intervall, nächste fällig", "Dernière dose, âge alors, intervalle, prochaine", "Last dose, age then, interval, next due"),
    "men_doses": ("MenACWY-Dosen (MenC zählt nicht)", "Doses MenACWY (MenC ne compte pas)", "MenACWY doses (MenC does not count)"),
    "rsv_ga": ("Geburtstermin, Schwangerschaftswoche an diesem Datum", "Terme, semaine de grossesse à cette date", "Due date, pregnancy week on this date"),
    "dtp_series": ("Tetanus-Grundimmunisierung (Tabelle 4)", "Primovaccination tétanos (tableau 4)", "Tetanus basic series (Table 4)"),
    "dtp_wound": ("Verletzung: Schwelle nach Tabelle 10", "Blessure : seuil selon le tableau 10", "Wound: threshold per Table 10"),
    "unknown_pregnant": ("Schwangerschaft offen: beide Fälle geprüft", "Grossesse inconnue : les deux cas vérifiés", "Pregnancy unknown: both cases checked"),
    "unknown_immunodeficiency": ("Schweregrad der Immunschwäche offen: mässig und schwer beide geprüft",
                                 "Degré de l'immunodéficience inconnu : modéré et sévère vérifiés",
                                 "Severity of the immunodeficiency unknown: moderate and severe both checked"),
    "unknown_history_confirmed": ("Impfausweis-Eintrag noch nicht bestätigt: mit und ohne ihn geprüft",
                                  "Inscription du carnet pas encore confirmée : vérifié avec et sans elle",
                                  "Record entry not confirmed yet: checked with and without it"),
    "unknown_fact": ("Angabe offen: beide Fälle geprüft", "Information inconnue : les deux cas vérifiés", "Fact unknown: both cases checked"),
    "unknown_dt_basic_complete": ("Grundimmunisierung offen: Auffrischung und Nachholimpfung beide geprüft", "Primovaccination inconnue : rappel et rattrapage vérifiés", "Basic series unknown: booster and catch-up both checked"),
}

# Names of calculation parameters, so the calculation reads in the chosen language.
PARAM = {
    "age": ("Alter", "âge", "age"), "birth": ("geboren", "né le", "born"), "basis": ("Regel", "règle", "rule"),
    "season_start": ("Saisonbeginn", "début de saison", "season start"), "done": ("erledigt", "fait", "done"),
    "last": ("letzte Dosis", "dernière dose", "last dose"), "next": ("nächste", "prochaine", "next"),
    "n": ("Dosen", "doses", "doses"), "t65": ("65. Geburtstag", "65e anniversaire", "65th birthday"),
    "imm": ("Immunstatus", "statut immunitaire", "immune status"), "age_last": ("Alter damals", "âge alors", "age then"),
    "interval": ("Intervall (Jahre)", "intervalle (ans)", "interval (years)"), "menc": ("MenC erhalten", "MenC reçu", "MenC received"),
    "first_age": ("Alter bei 1. Dosis", "âge à la 1re dose", "age at first dose"), "complete": ("vollständig", "complète", "complete"),
    "years": ("Schwelle (Jahre)", "seuil (ans)", "threshold (years)"), "due": ("fällig ab", "due dès", "due from"),
    "fact": ("Angabe", "information", "fact"), "term": ("Geburtstermin", "terme", "due date"),
    "ga": ("Woche", "semaine", "week"),
    "infection": ("bestätigte Infektion", "infection confirmée", "confirmed infection"),
    "min6": ("Ende der 6 Monate", "fin des 6 mois", "end of the 6 months"),
    "first": ("1. Dosis", "1re dose", "first dose"),
    "interval_months": ("Abstand (Monate)", "intervalle (mois)", "interval (months)"),
}
VALUE = {True: ("ja", "oui", "yes"), False: ("nein", "non", "no"), "none": ("keine", "aucune", "none"),
         "moderate": ("mässig", "modérée", "moderate"), "severe": ("schwer", "sévère", "severe")}

STATUS = {
    "due_now": ("jetzt fällig", "à faire maintenant", "due now"), "booster_due": ("Auffrischung fällig", "rappel dû", "booster due"),
    "catch_up": ("nachholen", "rattrapage", "catch-up"), "up_to_date": ("aktuell geschützt", "à jour", "up to date"),
    "due_later": ("später fällig", "plus tard", "due later"), "not_recommended": ("nicht empfohlen", "non recommandé", "not recommended"),
    "info_missing": ("Angabe fehlt", "information manquante", "information missing"),
    "doctor_needed": ("über den Arzt", "via le médecin", "doctor needed"), "on_request": ("auf Wunsch", "sur demande", "on request"),
}

# a catch-up or a booster whose date has passed: the status line says since when (next_due before today)
STATUS_SINCE = {
    "catch_up": ("nachholen, fällig seit {date}", "rattrapage, dû depuis le {date}", "catch-up, due since {date}"),
    "booster_due": ("Auffrischung fällig seit {date}", "rappel dû depuis le {date}", "booster due since {date}"),
}

# options of the question about an unconfirmed booklet entry ("history[i].confirmed"); no means remove the entry
# the clause after the status in the headline and VaccineDecision.status_text (engine.status_note)
STATUS_NOTE = {
    "order_pregnancy": ("ärztliche Anordnung nötig für die OKP (Schwangerschaft)", "ordre médical nécessaire pour l'AOS (grossesse)",
                        "doctor's order needed for OKP (pregnancy)"),
    "order_unknown_status": ("ärztliche Anordnung nötig für die OKP (kein Impfausweis, Status unbekannt)",
                             "ordre médical nécessaire pour l'AOS (sans carnet, statut inconnu)",
                             "doctor's order needed for OKP (no record, status unknown)"),
    "order_catchup": ("ärztliche Anordnung nötig für die OKP (Nachholen der Grundimmunisierung)",
                      "ordre médical nécessaire pour l'AOS (rattrapage de la primovaccination)",
                      "doctor's order needed for OKP (catch-up of the basic series)"),
    "order_post_exposure": ("ärztliche Anordnung nötig für die OKP (nach Exposition)", "ordre médical nécessaire pour l'AOS (après exposition)",
                            "doctor's order needed for OKP (after exposure)"),
    "contra_anaphylaxis": ("Kontraindikation (Anaphylaxie)", "contre-indication (anaphylaxie)", "contraindication (anaphylaxis)"),
    "contra_acute": ("schwere akute Erkrankung: heute nicht impfen", "maladie aiguë sévère : ne pas vacciner aujourd'hui",
                     "severe acute illness: do not vaccinate today"),
}
CONFIRM_OPTIONS = {True: ("Ja, Eintrag stimmt", "Oui, l'inscription est correcte", "Yes, the entry is correct"),
                   False: ("Nein, Eintrag streichen", "Non, supprimer l'inscription", "No, remove the entry")}

QUESTIONS = {
    "immunodeficiency": (
        ("Hat die Person eine Immunschwäche oder nimmt sie Medikamente, die das Immunsystem schwächen?",
         "La personne a-t-elle une immunodéficience ou prend-elle des médicaments immunosuppresseurs ?",
         "Does the person have an immunodeficiency or take immunosuppressive medication?"),
        {"none": ("Nein", "Non", "No"),
         "moderate": ("Ja (z. B. Methotrexat niedrig dosiert, Biologika, HIV, Dialyse)", "Oui (p. ex. méthotrexate faible dose, biologiques, VIH, dialyse)", "Yes (e.g. low-dose methotrexate, biologics, HIV, dialysis)"),
         "severe": ("Ja, schwer (Chemotherapie, Transplantation, JAK-Hemmer)", "Oui, sévère (chimiothérapie, greffe, inhibiteurs JAK)", "Yes, severe (chemotherapy, transplant, JAK inhibitors)")}),
    "heart_failure_covid_criterion": (("Herzinsuffizienz: NT-proBNP über 125 pg/ml oder eine Kardiomyopathie?", "Insuffisance cardiaque : NT-proBNP au-dessus de 125 pg/ml ou cardiomyopathie ?", "Heart failure: NT-proBNP above 125 pg/mL, or a cardiomyopathy?"),
                                      {True: ("Ja", "Oui", "Yes"), False: ("Nein", "Non", "No")}),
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
    "history": (("Wann wurde die erste FSME-Dosis verabreicht?", "Quand la première dose contre la FSME a-t-elle été administrée ?", "When was the first TBE dose given?"), None),
    "tbe_dose_count": (("Wie viele FSME-Dosen hat die Person erhalten?", "Combien de doses contre la FSME la personne a-t-elle reçues ?", "How many TBE doses has the person received?"),
                       {1: ("1", "1", "1"), 2: ("2", "2", "2"), 3: ("3 oder mehr", "3 ou plus", "3 or more")}),
    "pregnancy_week": (("In welcher Schwangerschaftswoche?", "À quelle semaine de grossesse ?", "Which week of pregnancy?"), None),
    "dt_basic_complete": (("Ist die Tetanus-Grundimmunisierung vollständig (mindestens 3 Dosen, als Kind meist 5 bis 6)?",
                           "La primovaccination contre le tétanos est-elle complète (au moins 3 doses, enfant en général 5 à 6) ?",
                           "Is the tetanus basic series complete (at least 3 doses; 5 to 6 if given in childhood)?"),
                          {True: ("Ja", "Oui", "Yes"), False: ("Nein oder unvollständig", "Non ou incomplète", "No or incomplete")}),
    "due_date": (("Wann ist der errechnete Geburtstermin? Er bestimmt den genauen Schwangerschaftstag.",
                  "Quel est le terme prévu ? Il fixe le jour exact de la grossesse.",
                  "What is the due date? It fixes the exact day of the pregnancy."), None),
    "birth_date": (("Wie lautet das Geburtsdatum? Das genaue Alter (heute, am 1.1.2027 oder bei der letzten Dosis) ändert die Antwort.",
                    "Quelle est la date de naissance ? L'âge exact (aujourd'hui, au 1.1.2027 ou à la dernière dose) change la réponse.",
                    "What is the birth date? The exact age (today, on 1 Jan 2027 or at the last dose) changes the answer."), None),
}

LANG_IX = {"de": 0, "fr": 1, "en": 2}
# contract I1: the date of the last dose when the record shows none (Question.input "date")
LAST_DOSE_Q = {
    "dtp_booster": ("Wann war die letzte Tetanusimpfung (dT, dTpa)? Datum aus dem Impfausweis.",
                    "Quand a eu lieu le dernier vaccin contre le tétanos (dT, dTpa) ? Date du carnet de vaccination.",
                    "When was the last tetanus dose (dT, dTpa)? Date from the vaccination record."),
}
LAST_DOSE_UNKNOWN = ("Datum unbekannt (Impfstatus unbekannt)", "Date inconnue (statut vaccinal inconnu)",
                     "Date unknown (vaccination status unknown)")


def fmt_date(d, lang):
    if isinstance(d, date):
        return d.strftime("%d.%m.%Y") if lang in ("de", "fr") else f"{d.day} {d.strftime('%b %Y')}"
    if isinstance(d, str) and len(d) == 7 and d[4] == "-" and d[:4].isdigit() and d[5:].isdigit():  # a month: 2026-10
        return f"{d[5:]}.{d[:4]}" if lang in ("de", "fr") else date(int(d[:4]), int(d[5:]), 1).strftime("%b %Y")
    return d


T["ask_pregnancy_week"] = QUESTIONS["pregnancy_week"][0]  # the clarifying question reuses the engine's wording

def text(key: str, lang: str, params: dict | None = None) -> str:
    if key not in T and "+" in key:  # a reason with appended clauses: "covid_age65+covid_inf_unknown"
        return " ".join(text(k, lang, params) for k in key.split("+"))
    tpl = T.get(key)
    if tpl is None:
        return key
    s = tpl[LANG_IX.get(lang, 0)]
    for k, v in (params or {}).items():
        if v is None:
            s = s.replace(f" ({{{k}}})", "").replace(f"({{{k}}})", "").replace(f"{{{k}}}", "")
    p = {k: fmt_date(v, lang) for k, v in (params or {}).items() if v is not None}
    try:
        return s.format(**p).strip()
    except (KeyError, IndexError):
        return s
