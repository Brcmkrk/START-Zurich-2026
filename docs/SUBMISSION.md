# Submission checklist

This is the handoff checklist for Efe's public submission. The form needs six fields: title, short description,
GitHub link, demo video, ZIP and thumbnail. Keep all final media and the private data pack outside this repository.

## Deadline and target

- Official Zürich event schedule: final submission Sunday at 08:00.
- Team target: submit by Sunday at 07:00, leaving time to recover from an upload or access problem.
- Source checked: [Hack League Zürich event schedule](https://app.hackleague.org/events/start-hack-league-zurich-2026).

## Form fields

| Field | Ready-to-use content | Owner / final check |
|---|---|---|
| Title | **Trusted Vaccine Navigator** (documentation/pitch name), or **VaxGuide CH** (the name currently shown by the app). | Efe chooses one spelling and uses it consistently. |
| Short description | Use the draft below; it is under 600 characters and contains only built features described in docs/PITCH.md. | Efe pastes it into the form and checks the platform counter. |
| GitHub link | https://github.com/Brcmkrk/START-Zurich-2026 | Efe makes the repository public only after the release gate, then tests it without authentication. |
| Demo video | Final uploaded link/file, following [docs/DEMO_VIDEO.md](DEMO_VIDEO.md). | Efe coordinates capture/export; Merouane checks the demo machine. The terms page states no video duration limit; confirm the form does not add one. |
| ZIP | Trusted-Vaccine-Navigator.zip built from a clean clone of final main; command below. | Efe builds and inspects the exact archive uploaded. |
| Thumbnail | Neutral pharmacy/citation visual from the brief in docs/DEMO_VIDEO.md. | Efe confirms creator, dimensions, format and upload. No company or vaccine brand names. |

### Draft short description

> Trusted Vaccine Navigator is a local pharmacist assistant for vaccination cases. It starts with booklet photos when available: uncertain entries are reviewed before they reach the rules engine. The engine asks only decision-changing facts, then shows recommendation, pharmacy permission and insurance coverage with cited evidence. It supports German, French and English, includes offline replay, a patient explainer and an incoming-call review queue. Deterministic rules keep the pharmacist responsible for the final decision.

This copy makes no accuracy, speed or coverage claim beyond the built flows documented in docs/PITCH.md. If the form
counts punctuation differently, shorten it without adding a new claim.

## Release gate before making the repository public

Run this gate on the final main commit, before changing GitHub visibility:

- No .env, API keys, tokens or local configuration files are tracked.
- No private case data pack, booklet scans, source spreadsheets, PDFs or presentation files are tracked. The pack stays
  outside the repository and is supplied through local DATAPACK_DIR configuration.
- No local_reads, audio files, model files or recordings of the team's voices are tracked. Synthetic fixtures and
  replay outputs are allowed only when they contain fictional data.
- No real patient, employer or unpublished research data is present.
- README, pitch, UI strings and examples contain no company branding or vaccine brand names.
- Every result number in the submission is backed by a script in eval/; case facts and design targets are labelled or
  removed from the final copy.
- Final main is clean, required checks pass, and the public GitHub link works without authentication.

Read-only PowerShell checks from the repository root:

~~~powershell
git status --short
git ls-files | Select-String -Pattern '(^|/)\.env($|\.)|(^|/)(data-pack|private-pack|local_reads)(/|$)'
git ls-files | Select-String -Pattern '\.(pdf|xlsx|pptx|wav|mp3|m4a|webm)$'
~~~

Review every match; a filename check is only a first pass.

## Build the ZIP from a clean clone

Run this exact PowerShell sequence in a temporary parent directory. The clone has no working-tree edits, and
git archive includes tracked files only:

~~~powershell
git clone --branch main --single-branch https://github.com/Brcmkrk/START-Zurich-2026.git submission-check
if ((git -C submission-check status --porcelain) -ne '') { throw 'submission clone is not clean' }
git -C submission-check archive --format=zip --output=Trusted-Vaccine-Navigator.zip HEAD
~~~

The archive must not contain the private data pack, .env, local_reads, audio recordings or model directories/files.
It may contain fictional fixtures, source code, tests, documentation and offline replay outputs.

List the archive and fail on forbidden entries:

~~~powershell
$entries = @(tar -tf Trusted-Vaccine-Navigator.zip)
$entries
$forbidden = $entries | Select-String -Pattern '(^|/)(\.env($|\.)|local_reads|audio|models)(/|$)|data-pack|private-pack|\.(wav|mp3|m4a|webm|bin)$'
if ($forbidden) { $forbidden; throw 'forbidden submission content found' }
$required = 'README.md', 'contracts/', 'docs/', 'backend/', 'frontend/', 'eval/'
foreach ($prefix in $required) {
  if (-not ($entries | Where-Object { $_ -eq $prefix -or $_.StartsWith($prefix) })) {
    throw "required archive path missing: $prefix"
  }
}
~~~

Inspect the archive manually once more before uploading it. Do not add the data pack, .env, local_reads, audio or
models to make a local demo easier to run.

## Demo video

- Follow [docs/DEMO_VIDEO.md](DEMO_VIDEO.md): booklet-first counter flow, one-fact jury flip, French, doctor-needed
  case, incoming-call review queue and patient explainer.
- Use fictional data only; keep the recording, raw audio and source project outside the repository and outside the ZIP.
- The [Hack League terms](https://hackleague.org/terms) do not state a video duration limit. The event page confirms
  the 08:00 final-submission deadline; confirm any upload-specific duration or file-size limit in the live form.
- Efe checks that the uploaded link opens in a private browser window and that captions, audio and the final frame work.

## Sunday run-sheet (local event time, 05:00–08:00)

| Time | Action | Evidence / stop condition |
|---|---|---|
| 05:00 | Freeze main; merge only release-critical fixes. | Clean branch; record the final commit SHA. |
| 05:10 | Make a clean clone and run the release gate. | No secret, private pack, local_reads, audio or model match. |
| 05:20 | Run the final evaluation commands from eval/, beginning with python eval/score.py --validate. | Save reports outside the public ZIP; regenerate only numbers present in the reports. |
| 05:35 | Update final pitch/form copy from those reports and built features. | No [TBD], unmeasured speed/accuracy claim or company/vaccine brand name in submitted copy. |
| 05:50 | Record the demo video on the frozen build. | Fictional data only; keep a text/replay fallback if a live device fails. |
| 06:30 | Export and inspect the video and thumbnail. | Link/file opens; captions, audio and thumbnail are readable. |
| 06:45 | Build Trusted-Vaccine-Navigator.zip from the clean clone and run the archive check above. | Required directories present; forbidden entries absent. |
| 07:00 | Submit the form with title, description, public GitHub link, video, ZIP and thumbnail. | Team target reached; save the confirmation screen/link. |
| 07:15 | Verify every submitted asset from a private browser or a second device. | Public repository, video and ZIP download without local credentials. |
| 07:30 | Rehearse the pitch and keep the frozen laptop/demo backup ready. | No code changes after this point unless the submission is broken. |
| 07:50 | Final confirmation and contingency window. | Confirm the platform shows the submission before the 08:00 cutoff. |

## Open decisions for Efe

- **Name:** choose Trusted Vaccine Navigator or the app's current VaxGuide CH; use the same choice in the form,
  video end card, thumbnail and ZIP filename.
- **History rewrite:** **No** is the protocol-compliant default. Do not rewrite or force-push main; submit the clean
  current history unless Efe explicitly gets a separate, coordinated decision.
- **Pitch moments from issue #19:** choose the final order from (a) the offline opening, (b) booklet-first review of
  uncertain entries, (c) the one-fact jury flip, (d) a citation checked on paper, and (e) the optional QR closer.
  The live phone population/callback rehearsal remains in progress (#55) and should be labelled accordingly if shown.
- **Media logistics:** confirm the presenter, recorder/editor, upload location, thumbnail creator, dimensions and
  export format before 05:50.
