# Submission checklist

This is the handoff checklist for the public submission. Efe owns the final submission; the other owners provide the
evidence and artifacts for their parts.

## Deadline and target

- Official submission closes Sunday at 08:00.
- Team target: submit by Sunday at 07:00, leaving time to recover from an upload or access problem.
- The rehearsal, ZIP and repository checks happen before the repository is made public.

## Form fields and owners

| Field | Owner | Source or artifact | Status before submit |
|---|---|---|---|
| Title | Efe | `README.md`, `docs/PITCH.md` | Use **Trusted Vaccine Navigator**; confirm the final title in the form. |
| Description | Efe, with JR/Cem/Merouane input | `docs/PITCH.md`, `docs/CASE.md`, measured outputs in `eval/` | Replace every measured-number placeholder only with a number produced by an `eval/` script. Keep the description neutral and avoid vaccine brand names. |
| GitHub link | Efe | `https://github.com/Brcmkrk/START-Zurich-2026` | Make the repository public only after the release gate below passes, then test the link in a private browser window. |
| Demo video | TODO(Efe): confirm recorder/editor; Merouane prepares the demo machine and Efe coordinates the final file | `docs/DEMO_VIDEO.md`, `docs/PITCH.md` | Record the agreed flow, use fictional data only, check the exported file, and upload the final link/file. |
| ZIP | Efe | Clean public `main` branch | Build after the final merge with the command below; inspect the archive before uploading. |
| Thumbnail | TODO(Efe): confirm creator/export format | `docs/DEMO_VIDEO.md` thumbnail brief | Neutral healthcare visual: no company branding, vaccine brand names or Swiss cross. Check the exported image opens before upload. |

## Release gate before making the repository public

Run this gate on the final `main` commit, before changing GitHub visibility:

- No `.env`, API keys, tokens or local configuration files are tracked.
- No private case data pack, booklet scans, source spreadsheets, PDFs or presentation files are tracked. The pack stays
  outside the repository and is supplied through the local `DATAPACK_DIR` configuration.
- No recordings of the team's voices or other private media are tracked. Synthetic fixtures and replay outputs are
  allowed when they contain fictional data only.
- No real patient, employer or unpublished research data is present.
- The README, pitch, UI strings and examples contain no company branding or vaccine brand names.
- Every number presented as a result is backed by a script in `eval/`; case facts and design targets are clearly
  labelled as such or removed from the submission copy.
- The final `main` branch is clean, the required checks pass, and the public GitHub link works without authentication.

Useful read-only checks from the repository root:

```sh
git status --short
git ls-files | grep -E '(^|/)\.env($|\.)|(^|/)(data-pack|GSK_Data_pack|recordings)/'
git ls-files | grep -E '\.(pdf|xlsx|pptx|wav|mp3|m4a|webm)$'
```

On PowerShell, replace `grep -E` with `Select-String -Pattern` if needed. Review every match rather than relying on a
filename pattern alone.

## Build the ZIP

Build the archive from the final, clean, public-ready `main` commit. `git archive` includes tracked files only, so it
does not include `.env`, the private data pack, `node_modules`, the Git directory or other untracked local files.

```sh
git switch main
git pull --ff-only origin main
git status --short
git archive --format=zip --output=../Trusted-Vaccine-Navigator.zip HEAD
```

After creating the ZIP:

1. Open the archive and confirm that `README.md`, `contracts/`, `docs/`, `backend/`, `frontend/` and `eval/` are
   present as expected.
2. Confirm that `.env`, private data-pack files and voice recordings are absent.
3. Keep the archive used for upload beside the final submission notes so the uploaded file can be identified later.

## Final rehearsal and handoff

- Efe runs the full presentation flow three times on the presenting laptop, as planned in `docs/PLAN.md`.
- JR confirms the decision engine and source/rule versions used in the demo.
- Cem confirms that every accuracy, baseline or timing number in the pitch has a reproducible `eval/` script output.
- Merouane confirms the frontend build, local API proxy, language switch and offline replay on the demo machine.
- Efe checks the video, thumbnail, GitHub link and ZIP together immediately before submission.

If an item is still undecided, record the owner and decision here rather than silently assuming it:

- TODO(Efe): final form copy and submission account check.
- TODO(Efe): final demo-video recorder/editor and upload location.
- TODO(Efe): final thumbnail creator, dimensions and upload location.
