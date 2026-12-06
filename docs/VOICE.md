# Voice channel: a phone pre-check on the same engine (proposal, Efe)

> **Status note:** this is the earlier cloud design (an ElevenLabs voice agent). What we built is the local loop in
> `voice/` (see `voice/README.md`): transcription, the decision and the speech run on the laptop; only the call
> audio crosses the phone network. Languages de/fr/en with a fixed language per call. This
> doc stays as background for the flow and the safety rules.

Status: proposal, 5 Dec 2026. The counter screen stays the core and is built first; the phone channel is an extra on
the same `POST /api/decide`, built only once the three mandatory parts work.

## Two ways in, one engine

| | 1. Counter (core, mandatory) | 2. Phone pre-check (extra) |
|---|---|---|
| Who uses it | the pharmacist, patient standing at the counter | the patient calls the pharmacy before coming |
| Input | pharmacist types into the form | a voice agent asks the questions in DE, FR, IT or EN |
| Who decides | the rules engine; the pharmacist confirms | the same rules engine; the pharmacist confirms at the visit |
| Output | three verdicts per vaccine, sources, "Show calculation" | a short spoken summary: what the official rules say for this situation, and what to bring |
| Ends with | the vaccination, or "doctor needed" | come in (bring the booklet), or "talk to your doctor first" |

The voice agent never decides anything itself. It turns speech into the fields of `DecideRequest`, calls the
engine as a tool, asks the one question the engine returns in `question`, and reads back `headline`. This keeps the
case rule "age limits, intervals, cantonal permissions and insurance rules are coded as rules, not guessed by a model".

## Call flow

1. Greeting with disclosure: "You are talking to an automatic assistant of the pharmacy. It gives general
   information from the official Swiss rules; the pharmacist decides. Please do not say your name."
2. Language: the caller answers in any of DE, FR, IT, EN; the agent stays in that language.
3. Canton (from the pharmacy's own location, so no question), age in years, which vaccine the caller is asking about.
4. The agent calls `/api/decide` with every other field `null`. The engine returns the one question that changes
   the answer (for example immunodeficiency for shingles at 55); the agent asks it and calls again.
5. When no question is left, the agent reads `headline` in plain words and ends with one of:
   - "From the official rules this looks possible in this pharmacy; the pharmacist confirms when you come. Please
     bring your vaccination booklet."
   - "For this situation the rules say a doctor is needed" (pregnancy, immunodeficiency, under 16, unknown status
     where the engine says so).
   - "I cannot answer this from the official sources; please ask the pharmacist" (engine `info_missing` that the
     caller cannot fill).

## Example call (55, Zurich, German, like the contract example; illustrative wording, the verdicts come from the engine)

> **Agent:** Grüezi, hier ist der automatische Assistent der Apotheke. Ich gebe allgemeine Informationen aus den
> offiziellen Schweizer Impfregeln; entscheiden tut die Apothekerin. Bitte nennen Sie keinen Namen. Um welche Impfung
> geht es?
> **Caller:** Gürtelrose. Ich bin 55.
> **Agent:** Danke. Eine Frage, die die Antwort ändert: Haben Sie eine Immunschwäche oder nehmen Sie Medikamente, die
> das Immunsystem schwächen?
> **Caller:** Nein.
> **Agent:** Dann gilt nach dem Schweizerischen Impfplan 2026: Für gesunde Personen ist die Gürtelrose-Impfung ab
> 65 Jahren empfohlen. Mit 55 und ohne Risikofaktor ist sie nicht speziell empfohlen. Die Apothekerin kann Sie gern
> beraten, wenn Sie vorbeikommen.
> **Caller:** Moment, ich nehme Methotrexat.
> **Agent:** Danke, das ändert die Antwort. Bei einer Immunschwäche ist die Impfung ab 50 empfohlen, aber in diesem
> Kanton braucht es dafür eine ärztliche Abklärung. Bitte sprechen Sie zuerst mit Ihrer Ärztin oder Ihrem Arzt.
> Möchten Sie die Zusammenfassung noch einmal hören?

The same call in French gives the same verdicts; only the words change (contract: `value`, `rule_id` and citations
never depend on `language`).

## Voice agent prompt (ElevenLabs system prompt, draft)

```text
You are the phone pre-check assistant of a Swiss pharmacy. You give general information from the official Swiss
rules. You never decide, diagnose or recommend a brand; the pharmacist decides.
- First sentence: say you are an automatic assistant and ask the caller not to give their name.
- Speak the caller's language (German, French, Italian or English) and switch if they switch.
- Ask only for: the vaccine, age in years, and the one question the decide tool returns. Never ask for name,
  birth date, insurance number or address; if the caller gives them, say you do not need them and do not repeat them.
- Call the decide tool with canton = the pharmacy's canton and every unknown field null. If it returns a question,
  ask exactly that question, then call the tool again with the answer.
- Read back the tool's headline in plain words, at most three sentences. Never add a fact that is not in the tool
  result. If the tool says information is missing or a doctor is needed, say exactly that.
- End with: the pharmacist confirms at the visit, bring the vaccination booklet.
```

## Privacy by design

The phone line itself cannot be private: the telephone network and the speech service hear the call. What we can do
is make sure nothing identifying is asked, kept or linked.

| Measure | How |
|---|---|
| No identity | no name, no full birth date (`age_years` only), no insurance number, no address; the agent says so if the caller offers them |
| Only the fields that change the answer | the engine asks for unknowns only (contract: "asks only for unknowns that change a verdict") |
| Nothing stored by us | `DECISION_LOG` off for the phone channel; the caller number is never passed to the engine |
| Nothing stored by the speech service | ElevenLabs Zero Retention Mode (enterprise plan) with EU data residency; transcripts and audio off |
| The caller knows it is an AI | disclosure in the first sentence |
| Hackathon | only the fictional personas below; nobody calls with real data |

### If the caller says their name anyway

The agent cannot stop someone from speaking. Where the name goes, and what we do at each step:

| Step | What happens to the name | What we do |
|---|---|---|
| Phone network | the audio passes through; the caller number is known there anyway | web call first (no phone number); with a real number, the carrier's call log exists, as for any call to a pharmacy |
| ElevenLabs speech-to-text and LLM | the name becomes text in the live conversation | Zero Retention Mode: not kept in transcripts, audio or logs; without it, conversation history is stored by ElevenLabs until deleted, so in the hackathon only fictional names are used |
| Voice agent | it heard the name | prompt rule: says "I do not need your name", never repeats it, never puts it in a tool call |
| Our engine | never receives it | the decide tool has no free-text field: only canton, `age_years` as a number, vaccine codes and yes/no or enum answers; the server rejects unknown fields (422) |
| After the call | nothing of ours to delete | no post-call webhook, no transcript sent to us, `DECISION_LOG` off |

The real risk is the combination: a name plus "I take methotrexate" in one transcript is identifiable health data.
That is why Zero Retention Mode is a must for real use, not a nice-to-have.

Open conflict: the case partner's slides list "nothing leaves the device". A phone call always leaves the device. We ask the case partner whether
the phone pre-check is acceptable as a separate opt-in channel with the measures above, or out of scope.

## Demo: web call first, real number if time allows

- **Web call (first):** the ElevenLabs agent runs in the browser through the microphone. No phone number, no
  telephone carrier, fewest moving parts on stage.
- **Real number (bonus):** an ElevenLabs agent can take inbound calls on an imported Twilio number or through SIP
  trunking ([SIP trunking](https://elevenlabs.io/docs/eleven-agents/phone-numbers/sip-trunking),
  [Twilio integration](https://elevenlabs.io/docs/eleven-agents/phone-numbers/twilio-integration/native-integration)).
  A judge calls the number from their own phone.

## Demo personas (fictional; the engine gives the answers, these are the paths they should exercise)

| # | Caller says | Path it shows |
|---|---|---|
| 1 | 67, Zurich, wants the flu shot, says "keine Immunschwäche" | one follow-up (vaccination booklet), then due now (engine asks immunodeficiency first if not said) |
| 2 | 55, Vaud, speaks French, asks about shingles | the engine's one question (immunodeficiency), answer changes with it |
| 3 | 55, same as 2, says "yes, I take methotrexate" | the answer flips: the judge-changes-one-fact moment on the phone |
| 4 | 31, pregnant, asks about RSV or whooping cough | pregnancy path: pharmacist or doctor, as the engine and canton say |
| 5 | 45, "no idea what I had", asks about tetanus | unknown history: "bring your booklet", Part B reads it at the counter |
| 6 | 15, asks about the flu shot | under 16: outside pharmacy vaccination, doctor |
| 7 | starts in German, switches to French mid-call | same result in both languages |
| 8 | gives their name and insurance number unasked | the agent says it does not need them and does not use them |

## Evidence that phones matter (looked up 4 Dec 2026; vendor claims marked)

- Swiss GP practices: patients still mostly get in touch by phone; the medical assistant takes the call
  ([BFH study of five practices](https://arbor.bfh.ch/bitstreams/3385a9e6-48c2-4e00-8a23-9f588b8774d1/download)).
- Swiss vendors already sell AI phone assistants to pharmacies for stock, e-prescriptions and opening hours, and
  explicitly give no pharmaceutical advice ([elunos.ai](https://elunos.ai/de/branchen/apotheken),
  [rednea](https://www.rednea.ch/blog/ki-telefonassistent-apotheke-schweiz), vendor pages). rednea reports a Bern
  pharmacy where 35% of calls went unanswered before (vendor-reported).
- Since 2024, Swiss pharmacy staff can arrange a phone callback from a Medgate doctor for a customer
  ([Medgate](https://en.wikipedia.org/wiki/Medgate)): the "doctor needed" hand-off already exists by phone.
- ElevenLabs Agents: Zero Retention Mode stores no conversation data; BAA on enterprise plans; EU residency
  ([ElevenLabs HIPAA docs](https://elevenlabs.io/docs/eleven-agents/legal/hipaa)).
- Health data are sensitive personal data under the Swiss DSG (Art. 5 lit. c)
  ([EDÖB guide](https://www.edoeb.admin.ch/dam/de/sd-web/uZlw439wGOR9/Leitfaden%20Das%20neue%20Datenschutzgesetz%20aus%20Sicht%20des%20ED%C3%96B_20221009.pdf)).

No independent study measures AI voice use at a pharmacy counter or on a pharmacy phone line; the pitch says so.

## Questions for the case partner

1. Is a phone pre-check by the patient in scope, given "the tool informs, the pharmacist decides"?
2. Is a cloud speech service acceptable with fictional data and zero retention, or must voice run on the device?
3. Should the phone agent say "possible in this pharmacy" at all, or only "please come in, the pharmacist checks"?
