"""Condition codes the pharmacist can tick, mapped to the risk lists of each vaccine.
Each list differs by vaccine (e.g. COPD: flu any stage, COVID-19 GOLD II-IV, pneumococcal GOLD 3+), so one
'chronic disease' flag would give wrong answers. Sources: D01 chapter 3.1 and D02 chapter 4."""

# flags: flu, covid, pcv (pneumococcal 18-64 risk), men (meningococcal risk), immuno (implied immunodeficiency level),
#        rsv_high (65-74 high risk), rsv_very_high (18-64 very high risk)
CONDITIONS = {
    # COVID-19 counts heart failure only with NT-proBNP > 125 pg/ml or a cardiomyopathy (D01 p29, D02 p17), so the
    # NYHA codes carry no covid flag and heart_failure_covid is ticked in addition when that criterion is met.
    "heart_failure": {"flu": True, "pcv": False, "rsv_high": True,
                      "de": "Herzinsuffizienz (NYHA II)", "fr": "Insuffisance cardiaque (NYHA II)", "en": "Heart failure (NYHA II)"},
    "heart_failure_covid": {"flu": True, "covid": True, "rsv_high": True,
                            "de": "Herzinsuffizienz NYHA II–IV mit NT-proBNP > 125 pg/ml oder Kardiomyopathie",
                            "fr": "Insuffisance cardiaque NYHA II–IV avec NT-proBNP > 125 pg/ml ou cardiomyopathie",
                            "en": "Heart failure NYHA II–IV with NT-proBNP > 125 pg/mL, or cardiomyopathy"},
    "heart_failure_severe": {"flu": True, "pcv": True, "rsv_high": True, "rsv_very_high": True,
                             "de": "Herzinsuffizienz NYHA III/IV", "fr": "Insuffisance cardiaque NYHA III/IV", "en": "Heart failure NYHA III/IV"},
    "chronic_heart_disease": {"flu": True,
                              "de": "Chronische Herzerkrankung", "fr": "Maladie cardiaque chronique", "en": "Chronic heart disease"},
    # D01 p25 (influenza 3.1 e) and D02 p7 list chronic lung disease "(insbesondere Asthma bronchiale)" for influenza;
    # the other lists need severe or uncontrolled asthma (severe_asthma)
    "asthma": {"flu": True,
               "de": "Asthma bronchiale", "fr": "Asthme bronchique", "en": "Bronchial asthma"},
    "copd": {"flu": True, "covid": True, "rsv_high": True,
             "de": "COPD GOLD II", "fr": "BPCO GOLD II", "en": "COPD GOLD II"},
    "copd_severe": {"hz": True, "flu": True, "covid": True, "pcv": True, "rsv_high": True, "rsv_very_high": True,
                    "de": "COPD GOLD 3-4", "fr": "BPCO GOLD 3-4", "en": "COPD GOLD 3-4"},
    "severe_asthma": {"hz": True, "flu": True, "covid": True, "pcv": True, "rsv_high": True, "rsv_very_high": True,
                      "de": "Schweres Asthma (orale Steroide)", "fr": "Asthme sévère (stéroïdes oraux)", "en": "Severe asthma (oral steroids)"},
    "asthma_severe": {"hz": True, "flu": True,
                      "de": "Schweres Asthma", "fr": "Asthme sévère", "en": "Severe asthma"},
    "asthma_rsv_risk": {"flu": True, "rsv_high": True, "rsv_very_high": True,
                        "de": "Asthma unter Dauertherapie oder mit Exazerbationen",
                        "fr": "Asthme sous traitement continu ou avec exacerbations",
                        "en": "Asthma on continuous therapy or with exacerbations"},
    "chronic_lung_disease": {"flu": True, "covid": True, "rsv_high": True, "rsv_very_high": True,
                             "de": "Chronische Lungenerkrankung (z. B. Lungenfibrose)", "fr": "Maladie pulmonaire chronique (p. ex. fibrose)", "en": "Chronic lung disease (e.g. fibrosis)"},
    "chronic_liver_disease": {"flu": True,
                              "de": "Chronische Lebererkrankung", "fr": "Maladie hépatique chronique", "en": "Chronic liver disease"},
    "liver_cirrhosis": {"flu": True, "covid": True, "pcv": True,
                        "de": "Leberzirrhose", "fr": "Cirrhose du foie", "en": "Liver cirrhosis"},
    "asplenia": {"flu": True, "pcv": True, "men": True,
                 "de": "Asplenie / Funktionsstörung der Milz", "fr": "Asplénie / dysfonction de la rate", "en": "Asplenia / spleen dysfunction"},
    "ckd": {"flu": True, "covid": True, "pcv": True,
            "de": "Niereninsuffizienz (GFR < 60)", "fr": "Insuffisance rénale (DFG < 60)", "en": "Kidney failure (GFR < 60)"},
    "dialysis": {"flu": True, "covid": True, "pcv": True, "immuno": "moderate", "rsv_high": True, "rsv_very_high": True,
                 "de": "Dialyse / terminale Niereninsuffizienz", "fr": "Dialyse / insuffisance rénale terminale", "en": "Dialysis / end-stage kidney disease"},
    "nephrotic_syndrome": {"flu": True, "pcv": True,
                           "de": "Nephrotisches Syndrom", "fr": "Syndrome néphrotique", "en": "Nephrotic syndrome"},
    "neurological_disease": {"flu": True,
                             "de": "Neurologische Erkrankung (z. B. Parkinson, Schlaganfall)", "fr": "Maladie neurologique (p. ex. Parkinson, AVC)", "en": "Neurological disease (e.g. Parkinson's, stroke)"},
    "diabetes_organ": {"flu": True, "covid": True, "pcv": True, "rsv_high": True,
                       "de": "Diabetes mit Auswirkung auf Herz, Lunge oder Niere", "fr": "Diabète avec atteinte du cœur, des poumons ou des reins", "en": "Diabetes affecting heart, lungs or kidneys"},
    "diabetes_uncontrolled": {"covid": True,
                              "de": "Diabetes mit HbA1c ≥ 8 % oder Spätkomplikationen", "fr": "Diabète avec HbA1c ≥ 8 % ou complications tardives", "en": "Diabetes with HbA1c ≥ 8% or late complications"},
    "diabetes_type1_uncontrolled": {"hz": True, "covid": True,
                                    "de": "Nicht ausreichend eingestellter Typ-1-Diabetes",
                                    "fr": "Diabète de type 1 mal contrôlé",
                                    "en": "Poorly controlled type 1 diabetes"},
    "obesity_35": {"covid": True,
                   "de": "Adipositas BMI 35-39", "fr": "Obésité IMC 35-39", "en": "Obesity BMI 35-39"},
    "obesity_40": {"flu": True, "covid": True,
                   "de": "Adipositas BMI ≥ 40", "fr": "Obésité IMC ≥ 40", "en": "Obesity BMI ≥ 40"},
    "cardiovascular_risk_2": {"covid": True,
                              "de": "Mind. 2 kardiovaskuläre Risikofaktoren (einer davon Diabetes oder Hypertonie)", "fr": "Au moins 2 facteurs de risque cardiovasculaire (dont diabète ou hypertension)", "en": "2+ cardiovascular risk factors (one diabetes or hypertension)"},
    "cancer_treatment": {"flu": True, "covid": True, "pcv": True, "immuno": "severe", "rsv_high": True,
                         "de": "Krebs unter Behandlung (Chemotherapie)", "fr": "Cancer sous traitement (chimiothérapie)", "en": "Cancer under treatment (chemotherapy)"},
    "transplant": {"flu": True, "covid": True, "pcv": True, "immuno": "severe", "rsv_high": True, "rsv_very_high": True,
                   "de": "Organ- oder Stammzelltransplantation", "fr": "Greffe d'organe ou de cellules souches", "en": "Organ or stem-cell transplant"},
    "hiv": {"flu": True, "covid": True, "pcv": True, "immuno": "moderate",
            "de": "HIV-Infektion", "fr": "Infection VIH", "en": "HIV infection"},
    "immunosuppressive_therapy": {"flu": True, "covid": True, "pcv": True, "immuno": "moderate", "rsv_high": True,
                                  "de": "Immunsuppressive Therapie (z. B. Methotrexat, Biologika, Kortison)", "fr": "Traitement immunosuppresseur (p. ex. méthotrexate, biologiques, cortisone)", "en": "Immunosuppressive therapy (e.g. methotrexate, biologics, steroids)"},
    "autoimmune_immunosuppressed": {"flu": True, "pcv": True, "immuno": "moderate", "rsv_high": True,
                                    "de": "Autoimmunkrankheit mit Immunsuppression (z. B. rheumatoide Arthritis)", "fr": "Maladie auto-immune sous immunosuppression (p. ex. polyarthrite rhumatoïde)", "en": "Autoimmune disease needing immunosuppression (e.g. rheumatoid arthritis)"},
    "complement_deficiency": {"flu": True, "pcv": True, "men": True,
                              "de": "Komplementdefekt / Eculizumab", "fr": "Déficit du complément / éculizumab", "en": "Complement deficiency / eculizumab"},
    "trisomy21": {"covid": True,
                  "de": "Trisomie 21", "fr": "Trisomie 21", "en": "Down syndrome (trisomy 21)"},
    # Specific forms that D05 Table 3 (RSV) lists; flu/COVID/PCV flags follow the broader code each one belongs to.
    "ischemic_heart_symptomatic": {"flu": True, "covid": True, "rsv_high": True, "rsv_very_high": True,
                                   "de": "Symptomatische ischämische Herzkrankheit trotz Therapie", "fr": "Cardiopathie ischémique symptomatique malgré traitement", "en": "Symptomatic ischaemic heart disease despite treatment"},
    "post_mi": {"flu": True, "rsv_high": True,
                "de": "Status nach Herzinfarkt", "fr": "Après infarctus du myocarde", "en": "After myocardial infarction"},
    "mi_last_12_months": {"flu": True, "covid": True, "rsv_high": True,
                          "de": "Herzinfarkt in den letzten 12 Monaten", "fr": "Infarctus du myocarde dans les 12 derniers mois", "en": "Myocardial infarction in the last 12 months"},
    "resistant_hypertension": {"covid": True, "rsv_high": True,
                               "de": "Therapieresistente Hypertonie (> 160 mmHg) oder mit Endorganschaden", "fr": "Hypertension résistante (> 160 mmHg) ou avec atteinte d'organe", "en": "Treatment-resistant hypertension (> 160 mmHg) or with organ damage"},
    "ckd_stage4": {"flu": True, "covid": True, "pcv": True, "rsv_high": True, "rsv_very_high": True,
                   "de": "Schwere Niereninsuffizienz ab Stadium 4 (GFR < 30)", "fr": "Insuffisance rénale sévère dès stade 4 (DFG < 30)", "en": "Severe kidney failure stage 4+ (GFR < 30)"},
    "stroke": {"flu": True, "covid": True, "rsv_high": True, "rsv_very_high": True,
               "de": "Status nach Schlaganfall", "fr": "Après AVC", "en": "After stroke"},
    "neuromuscular_breathing": {"flu": True, "rsv_high": True, "rsv_very_high": True,
                                "de": "Neuromuskuläre Erkrankung mit eingeschränkter Atmung (z. B. Myasthenie)", "fr": "Maladie neuromusculaire avec atteinte respiratoire (p. ex. myasthénie)", "en": "Neuromuscular disease limiting breathing (e.g. myasthenia)"},
    "hematologic_cancer": {"flu": True, "covid": True, "pcv": True, "immuno": "severe", "rsv_high": True, "rsv_very_high": True,
                           "de": "Leukämie, Lymphom oder Myelom", "fr": "Leucémie, lymphome ou myélome", "en": "Leukaemia, lymphoma or myeloma"},
    "immunosuppression_intensive": {"flu": True, "covid": True, "pcv": True, "immuno": "severe", "rsv_high": True, "rsv_very_high": True,
                                    "de": "Intensive Immunsuppression (Prednison > 20 mg/Tag, CAR-T, Kombinationen)", "fr": "Immunosuppression intensive (prednisone > 20 mg/j, CAR-T, combinaisons)", "en": "Intensive immunosuppression (prednisone > 20 mg/day, CAR-T, combinations)"},
    "hiv_cd4_low": {"flu": True, "covid": True, "pcv": True, "immuno": "severe", "rsv_high": True, "rsv_very_high": True,
                    "de": "HIV mit CD4 < 200/µl", "fr": "VIH avec CD4 < 200/µl", "en": "HIV with CD4 < 200/µL"},
    "primary_immunodeficiency": {"flu": True, "covid": True, "pcv": True, "immuno": "severe", "rsv_high": True, "rsv_very_high": True,
                                 "de": "Angeborener schwerer Immundefekt (z. B. CVID)", "fr": "Déficit immunitaire congénital sévère (p. ex. CVID)", "en": "Severe inborn immunodeficiency (e.g. CVID)"},
    "frailty": {"rsv_high": True,
                "de": "Gebrechlichkeit (Frailty)", "fr": "Fragilité", "en": "Frailty"},
    "celiac": {"pcv": True,
               "de": "Zöliakie", "fr": "Maladie cœliaque", "en": "Coeliac disease"},
    "cochlear_implant": {"pcv": True,
                         "de": "Cochleaimplantat", "fr": "Implant cochléaire", "en": "Cochlear implant"},
}

IMMUNO_RANK = {None: -1, "none": 0, "moderate": 1, "severe": 2}


def has(conditions, flag: str) -> bool | None:
    """True if any condition carries the flag; None if conditions are unknown."""
    if conditions is None:
        return None
    return any(CONDITIONS.get(c, {}).get(flag) for c in conditions)


def immuno_level(patient) -> str | None:
    """Effective immunodeficiency: the stated level, raised by conditions that imply one."""
    level = patient.immunodeficiency
    for c in patient.conditions or ():
        implied = CONDITIONS.get(c, {}).get("immuno")
        if implied and IMMUNO_RANK[implied] > IMMUNO_RANK[level]:
            level = implied
    if level is None and patient.immunodeficiency_present:
        level = "moderate"
    return level
