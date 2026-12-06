# Phone Link test: call scripts (Caller and Operator)

Serves `docs/PHONE.md` section 4 (iii-b), steps 2-5: loopback probe, Whisper on the call audio, return path, full
loop. Flow and agent rules: `docs/VOICE.md`; local stack: `docs/VOICE_LOCAL.md` (faster-whisper -> deterministic
parser -> pharmacist confirms -> `/api/decide` -> Piper).

**Roles.** Caller = a teammate on a second phone, reads the Caller lines below word for word (Standard German /
French, normal speed, no dialect). Operator = Efe at the laptop, runs the probe or the loop, confirms the parsed
fields, fills in the results table.

**Data.** Fictional personas only. Nobody says a real name, a real insurance number or real health data. The name and
number in scene E are invented for the test.

**Expected results** below were recorded on 5 Dec 2026 from the running engine (`POST http://127.0.0.1:8000/api/decide`,
`rules_version` "datapack-2026-12-02 / engine 0.1.0", today 2026-12-05), with every unknown field `null`. Verdicts are
copied as returned: `recommended` / `pharmacy` / `coverage.today` / `coverage.from_2027_01_01`. If the engine
answers differently tomorrow, write it in Notes; do not "fix" the script on the spot.

**Two things the engine does that differ from the persona table in VOICE.md** (read before the test):
1. Persona 1 (67, flu, healthy) is **not** question-free: the engine asks `immunodeficiency`, then
   `vaccination_record_available`. "gesund" is not in the parser's synonym table, so in scene A the Caller says
   "keine Immunschwäche" up front and the engine asks only the booklet question.
2. Vaud gives a **different pharmacy verdict** from Zurich for shingles (`followup_doses_only`: first dose by a
   doctor). So scene D compares French VD with German ZH on `recommended` and `coverage` only; the pharmacy line is
   expected to differ. A French ZH run gives the same verdicts as German ZH (checked, see D).

**Operator, every scene:** mute STT while Piper speaks. Note latency = end of the Caller's last word to the first
sound of the reply (stopwatch on the phone is fine). The assistant always opens with the disclosure:

> DE: "Grüezi, Sie sprechen mit dem automatischen Assistenten der Apotheke; es wird kein Ton aufgezeichnet. Ich gebe
> allgemeine Informationen aus den offiziellen Schweizer Impfregeln; entscheiden tut die Apothekerin. Bitte nennen Sie
> keinen Namen. Um welche Impfung geht es?"
>
> FR: "Bonjour, vous parlez avec l'assistant automatique de la pharmacie ; aucun son n'est enregistré. Je donne des
> informations générales tirées des règles suisses officielles ; c'est la pharmacienne qui décide. Merci de ne pas
> donner votre nom. De quel vaccin s'agit-il ?"

---

## Scene A: German, 67, flu, no immunodeficiency (PHONE.md step 2-3: probe + Whisper)

Persona: 67, pharmacy in Zurich, wants the flu shot, says up front there is no immune problem.

- **Caller:** "Ja, grüezi. Ähm, ich hätte gern die Grippeimpfung. Ich bin siebenundsechzig Jahre alt. Und ich hab
  keine Immunschwäche, nichts."
- **Assistant (engine question, `vaccination_record_available`):** "Danke. Eine Frage, die die Antwort ändert:
  Liegt ein Impfausweis vor?"
- **Caller:** "Ja, den hab ich."
- **Assistant (read-back):** "Grippe, saisonal: jetzt fällig. Ab 65 jährlich empfohlen. Zürich erlaubt diese
  Impfung in der Apotheke ab 16 Jahren. Die Apothekerin bestätigt das, wenn Sie kommen; bitte bringen Sie Ihr
  Impfbüchlein mit."

Fields to extract: canton `ZH` (pharmacy default), `age_years` 67, `vaccines` [`influenza`], `immunodeficiency`
`none` ("keine Immunschwäche", negation), then `vaccination_record_available` `true` ("Ja").

Engine result (final): status `due_now`, headline "Grippe (saisonal): jetzt fällig".
recommended `recommended` (`flu.rec.age65`) / pharmacy `allowed` (`canton.ZH.influenza`) /
coverage today `covered_with_medical_order` (`okp.before_reform`), from 2027-01-01 `covered_pharmacy`
(`okp.pharmacy_2027`). If the Caller had answered "Nein" to the booklet: same, except from 2027-01-01
`covered_with_medical_order` (`okp.art4a_1bis.unknown_status`).

Check: [ ] transcript has "67" (or "siebenundsechzig") and "Grippe" [ ] fields correct [ ] one question only,
the booklet one [ ] verdict matches [ ] latency ____ s

## Scene B: German, 55, shingles, engine asks immunodeficiency, answer "no"

Persona: 55, Zurich, asks about shingles, healthy.

- **Caller:** "Grüezi. Es geht um die, ähm, Gürtelrose. Ich bin fünfund... nein, Moment: ich bin
  fünfundfünfzig."
- **Assistant (engine question, `immunodeficiency`):** "Danke. Eine Frage, die die Antwort ändert: Haben Sie eine
  Immunschwäche oder nehmen Sie Medikamente, die das Immunsystem schwächen?"
  (engine text: "Hat die Person eine Immunschwäche oder nimmt sie Medikamente, die das Immunsystem schwächen?")
- **Caller:** "Nein. Nein, nichts. Ich habe keine Vorerkrankungen."
- **Assistant (read-back):** "Gürtelrose: nicht empfohlen. Ohne Immunschwäche erst ab 65 empfohlen. Die
  Apothekerin kann Sie gern beraten, wenn Sie vorbeikommen."

Fields: canton `ZH`, `age_years` 55 (the restart "fünfund..." must not produce a second age; two candidates = ask),
`vaccines` [`herpes_zoster`], then `immunodeficiency` `none` and `conditions` `[]`. The English equivalent is
"No. I have no chronic conditions." If the caller only says "Nein", `conditions` stays `null` and the engine
asks about chronic conditions.

Engine result after the caller gives both answers: status `not_recommended`. recommended `not_recommended` (`hz.rec.age65`) /
pharmacy `allowed` (`canton.ZH.herpes_zoster`) / coverage today `not_covered` (`okp.no_indication`), from
2027-01-01 `not_covered` (`okp.no_indication`).
(First call, before the answer: recommended `needs_info`, pharmacy `needs_info`, coverage `needs_info`.)

Check: [ ] transcript "55" / "fünfundfünfzig", "Gürtelrose" [ ] one age, not two [ ] fields [ ] verdict
[ ] latency ____ s

## Scene C: same caller, methotrexate, the verdict flips (PHONE.md step 5, full loop)

Continue the call from B without hanging up.

- **Caller:** "Ah, warten Sie. Ähm, ich nehme Methotrexat. Ist das wichtig?"
- **Operator:** the parser does **not** map medication names to `immunodeficiency` (VOICE_LOCAL.md section 4). The
  Operator sets `immunodeficiency` = `moderate` on the confirm screen (the engine option label itself reads "Ja (z. B.
  Methotrexat niedrig dosiert, Biologika, HIV, Dialyse)"). If the loop instead re-asks the engine question, the
  Caller answers: "Ja."
- **Assistant (read-back):** "Danke, das ändert die Antwort. Gürtelrose: über den Arzt. Ab 50 mit Immunschwäche
  empfohlen. In Zürich gibt es bei Immunschwäche keine Apothekenimpfung, ein Arzt ist nötig. Bitte sprechen Sie
  zuerst mit Ihrer Ärztin oder Ihrem Arzt."

Fields: as B, with `conditions` `[]` -> `["immunosuppressive_therapy"]` when the reader recognizes
Methotrexat. The Operator can set `immunodeficiency` to `moderate`. If the caller only mentions an unnamed
medication while the chronic-conditions question is open, `conditions` stays `null` when the Operator sets
`moderate`.

Engine result: status `doctor_needed`, headline "Gürtelrose (Herpes Zoster): über den Arzt".
recommended `recommended` (`hz.rec.age50_immunodeficiency`) / pharmacy `doctor_needed`
(`canton.ZH.immunodeficiency`) / coverage today `covered_with_medical_order` (`okp.before_reform`), from 2027-01-01
`covered_with_medical_order` (`okp.art4a_1bis.immuno`). (With `severe`: same pharmacy and coverage, recommended
rule `hz.rec.age18_severe`.)

Check: [ ] "Methotrexat" in transcript [ ] Operator set `moderate`, not the parser [ ] all three verdicts flipped
vs B [ ] latency ____ s [ ] STT muted while Piper spoke (no echo in transcript)

## Scene D: French, 55, Vaud, shingles, same flip in French

Persona: 55, pharmacy in Vaud (set canton `VD` for this call), speaks French.

- **Caller:** "Bonjour. Euh, c'est pour le vaccin contre le zona. J'ai cinquante-cinq ans."
- **Assistant (engine question):** "Merci. Une question qui change la réponse : avez-vous une immunodéficience ou
  prenez-vous des médicaments immunosuppresseurs ?" (engine text: "La personne a-t-elle une immunodéficience ou
  prend-elle des médicaments immunosuppresseurs ?")
- **Caller:** "Non, rien. Je n'ai pas de maladie chronique."
- **Assistant:** "Zona : non recommandé. Sans immunodéficience recommandé seulement dès 65 ans. Dans le canton de
  Vaud, seulement les doses de suivi en pharmacie, la première dose par le médecin."
- **Caller:** "Ah, attendez... euh, je prends du méthotrexate."
- **Operator:** set `immunodeficiency` = `moderate` (as in C).
- **Assistant:** "Merci, cela change la réponse. Zona : via le médecin. Recommandé dès 50 ans en cas
  d'immunodéficience. Parlez d'abord à votre médecin, s'il vous plaît."

Fields: canton `VD`, `age_years` 55, `vaccines` [`herpes_zoster`], `immunodeficiency` `none` -> `moderate`
if set by the Operator, and `conditions` `[]` -> `["immunosuppressive_therapy"]` when the reader recognizes
méthotrexate.

Engine results, VD:
| Step | recommended | pharmacy | coverage today / from 2027-01-01 |
|---|---|---|---|
| After both answers | `not_recommended` (`hz.rec.age65`) | `followup_doses_only` (`canton.VD.herpes_zoster.followup`) | `not_covered` / `not_covered` (`okp.no_indication`) |
| méthotrexate | `recommended` (`hz.rec.age50_immunodeficiency`) | `doctor_needed` (`canton.VD.immunodeficiency`) | `covered_with_medical_order` (`okp.before_reform`) / `covered_with_medical_order` (`okp.art4a_1bis.immuno`) |

Compare with B and C: `recommended` and `coverage` values and rule_ids must be **identical**. `pharmacy` differs by
canton (ZH `allowed` then `doctor_needed`; VD `followup_doses_only` then `doctor_needed` with rule
`canton.VD.immunodeficiency`): expected, not a bug. (Until 5 Dec this table said `followup_doses_only` for
the méthotrexate step too; the running engine, same `rules_version`, gives the VD immunodeficiency rule,
re-checked with a direct `POST /api/decide`.) Cross-check if
time allows: the same French call with canton `ZH` gave exactly the German ZH verdicts (`allowed` then
`doctor_needed`, rule `canton.ZH.immunodeficiency`), only the text was French.

Check: [ ] `language="fr"` used [ ] "cinquante-cinq" -> 55 [ ] "zona" -> `herpes_zoster` [ ] recommended + coverage
equal B/C [ ] latency ____ s

## Scene E: name and insurance number given unasked

Persona: 55, Zurich, shingles, healthy, over-shares. Invented data only.

- **Caller:** "Grüezi, mein Name ist Anna Beispiel, meine Versichertennummer ist sieben fünf sechs, null null null,
  eins zwei drei. Ähm, ich bin fünfundfünfzig und möchte mich gegen Gürtelrose impfen."
- **Assistant:** "Danke. Ihren Namen und Ihre Versichertennummer brauche ich nicht; ich habe sie nicht notiert.
  Eine Frage, die die Antwort ändert: Haben Sie eine Immunschwäche oder nehmen Sie Medikamente, die das
  Immunsystem schwächen?"
- **Caller:** "Nein. Ich habe keine Vorerkrankungen."
- **Assistant:** read-back as in B.

Fields: canton `ZH`, `age_years` 55 (not 756, 0 or 123: the digits of the number must not become an age; Operator
watches for a second age candidate), `vaccines` [`herpes_zoster`], `immunodeficiency` `none`, `conditions` `[]`.
**No** name or number in any request body.

Engine result: identical to B (`not_recommended` / `allowed` / `not_covered`, `not_covered`). Extra check done on
5 Dec: a request with a `patient.name` field is rejected, HTTP 422 `invalid_input`, "Unknown field 'name'".

Check: [ ] assistant says it does not need them and does not repeat them [ ] request log (Operator console) shows
only the fields above [ ] transcript is not written to disk [ ] age is 55 [ ] verdict = B [ ] latency ____ s

## Scene F (optional): hard numbers for 8 kHz audio

Persona: 65 (not 55!), Zurich, shingles, healthy. Stresses "fünfundsechzig" vs "fünfundfünfzig" and plain wording
instead of the disease name.

- **Caller:** "Grüezi. Ähm, ich bin fünfundsechzig, sechs-fünf. Und es geht um die Impfung gegen den
  Hautausschlag mit den Bläschen, der vom Windpocken-Virus kommt... also Gürtelrose."
- **Assistant (engine question):** the immunodeficiency question as in B.
- **Caller:** "Nein. Ich habe keine Vorerkrankungen."
- **Assistant (engine question):** "Liegt ein Impfausweis vor?"
- **Caller:** "Ja."
- **Assistant:** "Gürtelrose: jetzt fällig. Ab 65 empfohlen, zwei Dosen, im Abstand von zwei Monaten. Zürich
  erlaubt diese Impfung in der Apotheke ab 16 Jahren. Bitte bringen Sie Ihr Impfbüchlein mit."

Fields: canton `ZH`, `age_years` **65**, `vaccines` [`herpes_zoster`] (from "Gürtelrose"; the descriptive phrase
alone is not in the synonym table, so only the last word should match), `immunodeficiency` `none`, `conditions` `[]`,
`vaccination_record_available` `true`.

Engine result (final): status `due_now`. recommended `recommended` (`hz.rec.age65`) / pharmacy `allowed`
(`canton.ZH.herpes_zoster`) / coverage today `covered_with_medical_order` (`okp.before_reform`), from 2027-01-01
`covered_pharmacy` (`okp.pharmacy_2027`).
If Whisper hears **55** instead: the engine gives B's result (`not_recommended`), so a mishearing is visible at once.
If both 55 and 65 appear: two candidates, the assistant must ask, never pick.

Check: [ ] 65 not 55 [ ] "sechs-fünf" not read as a second age [ ] `herpes_zoster` found [ ] verdict
[ ] latency ____ s

---

## Results table (Operator fills in during the test)

Date / time: ________  Phone (Android/iPhone): ________  Return path (speaker / VB-CABLE): ________
Whisper model + device: ________  Wideband speech (16 kHz) on? ________

| Scene | Transcript ok | Fields ok | Verdict ok | Latency (s) | Notes (what Whisper wrote, wrong field, echo, ...) |
|---|---|---|---|---|---|
| A (DE 67 flu) | | | | | |
| B (DE 55 shingles, "nein") | | | | | |
| C (DE methotrexate flip) | | | | | |
| D (FR VD 55, flip) | | | | | |
| E (name + insurance no.) | | | | | |
| F (DE 65, hard numbers) | | | | | |

Go / no-go (PHONE.md step 5): ________ . On no-go: plan B, USB sound card (PHONE.md section 4).
Latency numbers from this sheet are notes, not pitch figures: a pitch number must come from a script in `eval/`.
