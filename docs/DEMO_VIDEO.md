# Demo video script

Two-minute product video for Trusted Vaccine Navigator. Record with fictional data only. Do not show the private data
pack, real patient information, vaccine brand names, company branding or a Swiss cross.

## Shot list

| Time | Shot | Screen and action | Voiceover / caption |
|---|---|---|---|
| 0:00–0:08 | Hook | Start on the counter landing view, with the booklet-first path visible. | “Start with what the pharmacist has: the booklet. The tool keeps uncertain entries out of the engine until they are reviewed.” |
| 0:08–0:25 | Booklet first | Upload one synthetic booklet image. Show clear entries continuing and an unsure entry sent to the pharmacist for Keep, Correct or Remove. Do not send an unsure entry to the engine. | “The reader does not pretend to know what it cannot read. The pharmacist decides what to keep, correct or remove.” |
| 0:25–0:45 | Reference case | Continue to the normal engine questions with the fictional reference case: age 55, canton ZH, influenza and herpes zoster, vaccination record available, immunodeficiency unknown. | “With the booklet reviewed, the assistant asks only for the fact that changes the verdict. Without a booklet, this is where the flow starts.” |
| 0:45–1:02 | Jury flip | Answer the question once with no immunodeficiency, then change the same fact to a fictional immunodeficiency case. Highlight the verdicts that changed and open one calculation panel. | “The judge changes one fact. The coded decision changes with it, and each result keeps its rule ID and source.” Say only the values actually returned by the rehearsed engine. |
| 1:02–1:15 | French | Switch the interface to French without clearing the case. Show the same verdict values and citations in French. | “The explanation changes language; the underlying result and evidence do not.” |
| 1:15–1:28 | Doctor-needed path | Reset the session and enter a fictional doctor-needed case, such as an unknown vaccination status or a pregnancy case confirmed during rehearsal. Pause on the cited referral result. | “When the rules require a doctor, the tool says so and leaves the decision with the pharmacist and medical professional.” |
| 1:28–1:48 | Incoming call | The pharmacist’s Incoming calls panel is built for the local voice-desk queue: it shows time, vaccines and collected answers, without a name, number or transcript, and can open the normal assessment and mark a call Called back. Live population from the phone loop and rehearsal are in progress (#55). | “The pharmacist sees the collected facts and evidence on screen, then calls the person back. The local queue stores no name, number or transcript.” |
| 1:48–2:04 | Patient explainer | Open the patient-facing explainer from the confirmed result. Show the plain-language answer, evidence link and pharmacist disclaimer. | “The same evidence can be explained clearly to the patient, without a product recommendation.” |
| 2:04–2:20 | Close | Return to the result summary with the source panel visible. End on the product name and the fictional-data notice. | “Ask the right question, show the source, and keep the final decision with the pharmacist.” |

## Phone scene (20 seconds, insert after the French scene)

Show the local phone loop. The fictional caller asks about shingles at age 55, then says they take methotrexate.
Show the pharmacist's Incoming calls panel when the local voice-desk queue is available, open the call into the normal
assessment, and show the app summary changing to **doctor needed**. The caller hears no verdict; the agent ends with
"the pharmacist will call you back." Live population of this panel from the phone loop is in progress (#55). Voiceover:
"The agent collects the facts, and the pharmacist reviews the evidence and calls back."

Run the exact phone command from `voice/README.md` with the engine already running:

```powershell
$py = "$env:USERPROFILE\voice-venv\Scripts\python.exe"
& $py -m voice.phone_loop --lang de --canton ZH
```

If the call or audio device fails during capture, use the on-screen text fallback with the same fictional dialogue
and engine result:

```powershell
& $py -m voice.phone_loop --lang de --canton ZH --text
```

Label the fallback as text mode in the edit; do not claim that a phone call was recorded. Show the call in the
pharmacist's Incoming calls list (time, vaccines, answers; no name, number or transcript) and mark it called back. If
the queue is not available, keep this as an on-screen storyboard and label live population as in progress (#55).
Shift the booklet, patient-explainer and close shots 20 seconds later in the final timeline; the full cut is 2:20.

## Capture notes

- Use a clean browser profile and a fixed fictional case. Do not type a real name, date of birth, address, phone
  number or health record.
- Rehearse the reference case, the jury flip and the doctor-needed path on the live engine before recording. Write down
  the actual status, verdict values and question; do not narrate a result that was not seen.
- Keep the exact citation panel visible at least once. Do not zoom in on private files or copy passages from the
  private data pack into the video.
- Use the local API and the local frontend. If the live engine is unavailable, use the fixed offline replay mode and
  label the scene as a recorded fictional response.
- Record the final video outside the repository. The public ZIP must contain no source recording or voice clips.
- Add captions for the voiceover and ensure the UI language shown in each scene matches the spoken language.

## Presenter handoff

- TODO(Efe): confirm the presenter, recorder and final upload location.
- Merouane's demo-machine owner role covers the browser, local API proxy, language switch and offline replay check.
- JR confirms that the shown rule IDs and citations match the engine output.
- Cem confirms that no measured accuracy, timing or baseline number is spoken unless it comes from `eval/`.
- Efe keeps the final video, thumbnail, public repository link and ZIP together for submission.

## Thumbnail brief

Create a landscape thumbnail that reads clearly at small size:

- Main copy: **Ask. Check. Show the source.**
- Supporting copy: **Trusted Vaccine Navigator** and **Fictional prototype**.
- Visual: a generic pharmacy counter, a neutral shield/check motif, a short verdict card and a visible source/citation
  panel. Use the approved neutral product palette rather than partner branding.
- Do not use a company logo, company name, vaccine brand name, Swiss cross, real patient image, real booklet or private
  data-pack screenshot.
- Keep the text high-contrast and large enough for a small preview; do not communicate an unmeasured speed or accuracy
  number.
- Suggested alt text: “Trusted Vaccine Navigator showing a pharmacist decision card with cited sources.”

TODO(Efe): confirm the final thumbnail dimensions, creator and export format before upload.
