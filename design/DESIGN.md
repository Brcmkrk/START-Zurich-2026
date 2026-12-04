# VaxGuide CH: counter screen design contract (v3)

This contract specifies the counter screen for the frontend port on branch `task/31-vaxguide-spec` (React, Vite, TypeScript, Tailwind 4, React Hook Form, `react-i18next`). It aligns with Bora's specification in issue #9 and supports Merouane's frontend review. The working reference runs against the backend engine from `design/proto/`, and the verification scripts live in `design/tools/`.

## Answers for issue #34

The reference defines its tokens in `design/proto/tokens.css` using the exact values from issue #9 under the same names as the `@theme` block in `frontend/src/styles/index.css` on the frontend branch.

The screen presents results in a matrix of vaccine columns and legal-layer rows beside a single-state right-hand panel. The reference covers every results-view element listed on issue #34:

| Issue #34 element | Location in the reference |
|---|---|
| Per-vaccine status line | Each vaccine column header in the matrix (glyph plus word, plus next due date when present) |
| Four verdicts (recommendation, pharmacy in this canton, OKP today, OKP from 1 Jan 2027), each with reason and expandable citations | The four matrix rows per vaccine; each cell shows verdict, one-sentence reason, and clickable source labels that open full citations in the panel |
| Show calculation | `"Berechnung anzeigen"` control in each vaccine column header, opening calculation steps in the panel |
| The one question with option buttons and caused changes | Open-question state in the panel (`"Antwort"` and `"ändert"` columns), with hover/focus preview in the matrix and a post-answer receipt in the panel |
| Conflicts | Bordered conflict box inside the `"Berechnung anzeigen"` panel view |
| Coadministration | Single line directly below the matrix |
| Disclaimer | Footer below the board, alongside data pack and engine version |
| DE / FR / EN | Language switcher in the top utility line; values stay intact while visible words change |

The verification scripts `design/tools/check.py`, `design/tools/calm.py`, and `design/tools/axe.py` each accept a base URL. They run directly against the frontend dev server once the port keeps the DOM hooks listed in the Verification section. On this revision, `check.py` passes all 39 pharmacist-flow checks, and `axe.py` reports 0 serious or critical violations across eight states.

## Pharmacist workflow

The pharmacist moves through the counter screen in order:

1. Types or pastes the person's question in DE, FR, or EN, or sets the facts by hand.
2. Reads one column per vaccine with four answers.
3. Answers the one open question after seeing how many verdicts each answer changes.
4. Opens the passage behind any answer.
5. Changes any fact where it is named, or switches language: values stay, words change.
6. Starts a new consultation; nothing about the person is kept.

## Screen composition

The screen stacks from top to bottom in the following bands:

- **Utility line:** Displays the wordmark `"VaxGuide CH"`, `"Stichtag 05.12.2026"`, the `DE`, `FR`, and `EN` language buttons, and `"Neue Beratung"`.
- **Case line:** The `h1` names age and canton once, such as `"55 Jahre · Kanton Zürich"`. Each part is a button that opens its editor, and age and canton appear nowhere else as facts.
- **Question line:** Sits directly below the `h1` and displays the question as asked alongside `"Frage ändern"`. Words that set a fact are underlined without inline tags. After reading, the app removes the question from the address bar and browser history; a person's question never stays in the URL.
- **Fact strip:** Holds only health facts (`Immunschwäche`, `Erkrankungen`, `Schwanger` when it can matter, and any other fact that is set or asked) plus `"+ Weitere Angabe"`. Unknown is an explicit value shown as `"? offen"` in the warning colour. The fact the engine asks about carries a 3 px accent mark on its top edge. Clicking any fact opens its editor directly below the strip.
- **Board:** Places the matrix, a 2.5rem gutter for the change bracket, and the side panel (19 to 25rem wide) side by side.
- **Matrix:** Renders as one ruled sheet where vaccines are columns and the four legal layers are rows labelled by source or date (`"Impfplan 2026"`, `"kantonales Recht"`, `"05.12.2026"`, `"01.01.2027"`). A 3 px ink rule above the 2027 row marks the reform. The top-left corner holds `"Impfungen ändern"`. Each column header shows the vaccine name, subtitle, overall status line (glyph plus word, such as `"Arzt nötig"`, and next due date when present), and `"Berechnung anzeigen"`. Each cell shows a verdict (glyph plus bold word), a one-sentence reason, and quiet source labels (such as `"Impfplan · S. 25"` and `"MedBV § 24 Abs. 3"`). Clicking a verdict or source opens its evidence in the panel.
- **Coadministration line:** Appears directly under the matrix, such as `"Am gleichen Termin: ..."`.
- **Footer:** Displays the disclaimer `"Allgemeine Information aus offiziellen Quellen. Die Apothekerin oder der Apotheker entscheidet. Nichts zur Person wird gespeichert, nur die gewählte Sprache."` together with the data pack and engine version.

## Panel states

The right-hand panel renders one state at a time.

### Open question

This state opens with the small label `"Offene Frage"` and the engine's question as the panel heading. Answer buttons are formatted in two columns labelled `"Antwort"` and `"ändert"`, showing how many verdicts each answer changes. Below the options sits the hint `"Zeigen Sie auf eine Antwort: Die Tabelle zeigt vorab, was sie ändert."`

Hovering or focusing an answer button previews its effect in the matrix. Each affected cell takes the change wash, its current verdict turns grey with a strikethrough, and the new value appears beneath a dashed line. Long option lists, such as chronic conditions, include a search field labelled `"Erkrankung suchen"`. The safest answer is never pre-highlighted.

### Receipt

After an answer, the panel switches to a receipt showing the changed fact, such as `"Immunschwäche ~~offen~~ → Ja"`, next to an `"Ändern"` control. A heading reports the total change count, such as `"8 Urteile geändert"`, followed by one tab per vaccine with its individual count.

Each changed verdict appears inside a `<details>` row, with the first row expanded by default. Each row shows the layer name, the old → new verdict transition, the source label, and the document line, using `"OKP ab 01.01.2027"` for the reform row. Below that sit the quoted passage with deciding words marked and the `"Beleg"` and `"Original öffnen"` buttons. When a quoted source is in a different language from the screen, the document line notes it, such as `"texte original en allemand"`.

Switching languages preserves the receipt's previous value in the newly selected language. Adding a vaccine reports `"N neue Urteile"` rather than zero changes. When an answer opens a follow-up question, the receipt header remains above the new question with a `"Was sich geändert hat"` link.

### Evidence

Selecting a cell verdict or source opens its evidence view in the panel. It displays the vaccine and layer, verdict, reason, and rule id. Each supporting source appears as a slip containing title, page, section, version, the quoted passage with deciding words marked, and `"Original öffnen"`.

### Calculation and conflicts

Selecting `"Berechnung anzeigen"` opens the calculation steps as a definition list with rule ids. Any rule conflict appears here inside a bordered box stating which rule wins over which and naming the precedence rule.

### Nothing open

When no question, receipt, evidence, or calculation is open, the panel shows `"Keine Angabe fehlt"` followed by one line explaining how sources work.

## Other states and responsive layout

- **Empty:** Shows the question form with example questions.
- **Engine down:** Displays a named error (`"nicht erreichbar"`) with a retry control and the command that starts the engine.
- **No table yet:** When age or canton is missing, the panel stands alone at 34rem width asking for the missing fact.
- **Eight vaccines (a booklet):** Columns keep their width and scroll horizontally inside the matrix frame while the layer column stays sticky. The frame becomes a focusable, labelled region only when it actually scrolls, and the page never scrolls sideways.
- **Viewport below 64rem:** The panel moves above the matrix, the gutter bracket is hidden, and evidence opens as a bottom sheet (`<dialog>` opened with `showModal()`).
- **Matrix width below 34rem:** A container query on the frame regroups the matrix by layer into one block per vaccine, each labelled with its vaccine name.
- **Phone (390 px):** Uses the same narrow layout with no sideways page scroll.

## Calm rules and measured results

The rules below define visual quiet in measurable terms:

1. Name every fact once: age and canton appear only in the `h1`, and health facts appear only in the fact strip.
2. Render a missing fact as a coloured word with a `"?"` glyph, never as a tinted block. Zero cells are tinted at rest.
3. Keep sources visible but quiet: small, bold, muted grey text that takes colour only on hover.
4. Show a reason identical across a whole row once visually at wide widths while keeping the copies available to screen readers.
5. Allow at most three underlined controls on the first screen; render other controls as bold action-coloured text without underline until hover.
6. Make a change loud briefly, then let it settle: changed cells receive a wash that fades over 1.6 s, leaving only a 3 px slate left edge and the struck old value beside the new verdict. A bracket in the gutter joins the changed rows to the receipt. Under reduced motion there is no animation, while the edge, struck value, and bracket remain visible.
7. Move nothing on load. The initial render uses no transition, while a changed fact cross-fades through a same-document view transition.

Measurements come from `design/tools/calm.py` at 1600 x 1000 on the case `"55, Zürich, flu and shingles"`, with the engine at `task/2-engine` b3f683d:

| State | Words in view | Underlined controls | Tinted cells | Bottom of the 2027 row |
|---|---|---|---|---|
| v2, open question | 305 | 13 | 7 | 964 px |
| v3, open question | 264 | 3 | 0 | 840 px |
| v3, after the answer | 262 | 3 | 0 | 851 px |

Text inside a closed `<details>` (the same-visit source quote) is not counted, because it is not on screen. After the answer, the disclaimer footer sits just below the 1000 px fold.

The only string shown three times or more is the verdict `"Angabe fehlt"`, which appears 9 times while the question is open and is the state itself.

## Tokens (`design/proto/tokens.css`)

Part 1 of `design/proto/tokens.css` holds the spec values under the frontend `@theme` names:

| Token | Value | Notes |
|---|---|---|
| `primary` | `#b84309` | hover `#9a3807`, soft `#fbeee7` |
| `accent` | `#f36c21` | marks only, 3:1, never text |
| `page` | `#f5f6f7` | page ground |
| `surface` | `#ffffff` | sheet and panel surface |
| `ink` | `#20262c` | primary text |
| `ink-muted` | `#58616a` | muted text |
| `line` | `#d5d9de` | dividers |
| `line-strong` | `#7a848e` | form-control borders, 3:1 |
| `success` | `#216647` | soft `#e7f2ec` |
| `warning` | `#8a5700` | soft `#fbf1dc` |
| `error` | `#b42318` | soft `#fbeae8` |
| `info` | `#2d4f6c` | soft `#e8eff5` |
| font | `Source Sans 3` | variable font |
| radius | `4 px`, `6 px` | controls and containers |
| `shadow-sm` | `0 1px 2px rgb(32 38 44 / 0.06)` | table frame only |
| target | `44 px` | interactive control height |

Part 2 assigns each value a single job on the screen, and the prototype CSS uses only these role names:

| Role | Token | Used for |
|---|---|---|
| Yes in this row (recommended, allowed, covered in pharmacy) | `success` | Verdict word and check glyph |
| Restriction (doctor needed) | `error` | Verdict word and arrow glyph |
| A fact is missing (`needs_info`) | `warning` | Verdict word and `"?"` glyph, `"? offen"` |
| Yes under a condition, later, or optional | `ink` | Verdict word with document or open-circle glyph |
| No (not recommended, not covered) | `ink-muted` | Verdict word with dash glyph |
| You can act here | `primary` (soft for highlighted question words) | Links, buttons, focus ring, selected cell, the open-question panel's top rule, answer buttons |
| This just changed | `info`, `info-soft` | Changed cell edge and wash, struck old values, the bracket, the answer preview |
| The fact the engine asks about | `accent` | 3 px mark only |
| Deciding words in a quoted source | `accent` mixed 22% into `surface` | Mark background |
| Cell grid | `line` mixed 55% into `surface` | Inner grid, quieter than the frame |

Every state carries a glyph, a word, and a colour, so it survives greyscale printing and colour blindness. `primary` and `error` are close in hue, and the reference keeps them apart by form. A verdict always pairs a glyph with a larger bold word, whereas an action uses small bold text without a glyph or a bordered button. Slate (`info`) is neither a verdict colour nor the action colour, so a change is never read as a verdict or as a button. Every text colour reaches at least 4.5:1 contrast on every ground it sits on, checked by `axe.py` across all tested states.

## Typography, shape, and targets

The screen uses Source Sans 3 variable (OFL), self-hosted from `@fontsource-variable/source-sans-3` 5.3.1, matching the package on the frontend branch. The licence file sits in `design/proto/fonts/`.

Body text is 16 px, the `h1` scales from 28 to 32 px with `clamp()`, vaccine names and panel headings are 22 px, verdicts are 19 px bold, and sources are 13 px bold. Tabular figures apply everywhere, and dates add slashed zero.

Controls use a 4 px radius, while the table frame, panel, editor, and bottom sheet use a 6 px radius. The table frame is the only element with `shadow-sm`.

Buttons, fields, chips, tabs, and language buttons use a 44 px target height. Small text controls (sources, `"Berechnung anzeigen"`, verdicts, and the `h1` buttons) keep their visual text size and add an invisible hit band of the same height through `::after` with negative inset. Stacked sources sit 20 px apart so adjacent hit bands never overlap. In `check.py`, `elementFromPoint` probes 21 px above and below every on-screen control's centre at two vaccines and at eight.

## Web platform choices

All choices below are verified in Chrome:

- **View transitions:** Call `document.startViewTransition` only when supported and when reduced motion is not requested. Move focus to the panel heading after the update, and include a CSS guard that drops the animation under reduced motion as well.
- **Dialog:** Implement the narrow evidence sheet as a native `<dialog>` opened with `showModal()`, using `closedby="any"` and `overscroll-behavior: contain` on both the dialog and its backdrop.
- **Table:** Use a real `<table>` with row headers. Apply `tabindex="0"`, `role="region"`, and an accessible label to the scrolling frame only while it scrolls.
- **Disclosure:** Use `<details>` for secondary content in the receipt.
- **Live region:** Include one visually hidden `role="status"` region to announce the case after reading and the count of changed verdicts after an answer. Add no other live regions and no labelled sections.
- **Text rendering:** Apply `text-wrap: balance` on headings, `text-wrap: pretty` on body text, and `font-size-adjust: from-font` so fallback fonts preserve the x-height while Source Sans 3 loads.
- **Motion:** Gate animations under `prefers-reduced-motion: no-preference`.

## Verification and DOM hooks

All verification tools run in Python with Playwright and Chrome, and each accepts the base URL of the page under test.

- **`design/tools/check.py <base>`:** Drives the pharmacist workflow against the local engine. It checks that every `needs_info` cell renders as missing, that the count on `"Nein"` matches the engine's diff, and that Tab focus previews exactly the affected cells. It verifies that answered cells match the preview count with old values visible, that the receipt reports the count and marks deciding words, and that switching to French preserves every verdict state. It also checks that editing a fact in the case line re-decides, negative ages are refused, added vaccines report as new verdicts, the question leaves the URL, and no underlined span cuts a word. For layout, it checks that the panel stays readable without a table, the booklet view scrolls inside the frame only, narrow viewports open the evidence sheet, and phone width has no sideways scroll. It also confirms that an unreachable engine shows a named error. Finally, it asserts that no console errors occur, verifies the spec font and colours, and tests hit targets across every on-screen control at both vaccine counts. Three checks cover engine questions that are easy to drop in a port: a language switch while an answer is still loading keeps that answer's changed cells and receipt; the question about an unconfirmed booklet entry (`history[i].confirmed`) is answered into the `history` list, where "no" removes the entry, never sent as a patient key (the engine rejects unknown keys with 422); and the `due_date` question takes a date input with today as its minimum.

`check.py` exits with status 1 when any check fails, so a CI step can gate on it. The checks added in this revision were mutation-tested: ten planted defects (the pending answer not carried or not relabelled, "no" on a booklet entry confirming it, the dose field sent as a patient key, the option list's labels escaping its scroller, "null" in the sheet, focus returned to the wrong cell or dropped on rebuild, conflict sides swapped, the principle left as a code) each turn their check to FAIL.

A pharmacist consumer run on this revision added ten more, each failing on the commit before its fix:
- With eight vaccines the page ends at its footer. A hidden label inside the 24-option list once escaped the list's scroll clipping and added 1150 px of blank page.
- In a table that scrolls sideways every reason stays visible, and the label column and its corner stay put with an edge. The rule that shows a row's shared reason only once applies only when all columns fit.
- At 390 px every reason stays inside the screen. The eight-column width is a CSS rule on `--n`, so the stacked layout can drop it.
- At 390 px the evidence sheet has no stray text. Panels are filled through a helper that drops empty slots, because `replaceChildren(null)` prints the word "null".
- The same-visit line names its source, which opens in place.
- Focus survives the panel rebuild when the answer previews arrive. Opening a fact editor moves focus into it, closing it returns focus to the fact, and Escape closes a source or calculation back to the cell that opened it.
- A rule conflict names both sources and the principle (for example "die speziellere Regel geht vor"). The engine sends `winner` and `loser` as citations, not rule ids.
- The first table after the age is entered reports its verdicts as new, not "Kein Urteil geändert".
- After a dose is added under "Weitere Angabe" the dose form stays open, because the editor follows the fact into the strip.
- A question with no recognised facts says so under the quoted question.
- With the engine down, the start command names the port the page tried.
- **`design/tools/calm.py <base>`:** Measures the first-screen counts reported in the table above.
- **`design/tools/axe.py <base>`:** Runs `axe-core` for WCAG 2.2 A, AA, and best practice across empty, open question, answer preview, changed, evidence, French, the evidence sheet at 800 px, and phone width. It fails on serious or critical issues. On first run it fetches `axe-core` 4.14.1 (MPL-2.0) from the npm registry into `design/tools/vendor/` (not committed) and checks it against a pinned SHA-256.
- **`design/tools/shoot.py <base> <out-dir>`:** Saves screenshots of nine states for side-by-side comparison. Screenshots stay uncommitted because they show quoted source passages from the data pack.

### DOM hooks required by the checks

The frontend port keeps these ids, classes, and data attributes so the verification scripts run unchanged, or updates the selectors in `design/tools/`:

| Selector / attribute | Role in checks |
|---|---|
| `#ask-input` | Question input field |
| `#case-h` with `[data-edit=age]` and `[data-edit=canton]` | Case-line heading and age/canton edit buttons |
| `#read mark` | Underlined spans in the parsed question |
| `#editor` (`select`, `input[type=number]`, `.chip`) | Inline fact editor controls |
| `#intro li` | Example questions in the empty state |
| `#panel` (`h2`, `blockquote mark`, `.show-changes`) | Panel heading, marked source passages, and receipt link |
| `#sheet` | Narrow-viewport evidence `<dialog>` |
| `#bracket .b-tick` | Gutter bracket ticks for changed rows |
| `.matrix .corner .quiet` | `"Impfungen ändern"` control in the matrix corner |
| `thead th.vx-head` | Vaccine column headers |
| `tbody tr` with `th` per layer | Matrix layer rows and row headers |
| `tr[data-layer="coverage.from_2027_01_01"]` | Reform coverage row |
| `td[data-key]` (`<vaccine>.<layer>`) with `s-pos`, `s-stop`, `s-cond`, `s-ask`, `s-later`, or `s-no` and `.verdict` | Verdict cell, state class, and verdict button |
| `td.previewing` | Cells affected by the focused or hovered answer option |
| `td.changed` with `.was` | Changed cells and their struck previous value |
| `.q-opt` with `.o-n` | Answer option buttons and their verdict-change count |
| `.q-text`, `.q-input input` and `.q-input button` | Question text, and the free-entry field (date or number) with its apply button |
| `#coadmin .co-src summary` | Source of the same-visit line |
| `[data-fact=<field>]`, `.fact.add`, `#editor .hist` | Fact strip buttons, "Weitere Angabe", and the dose form |
| `.matrix .corner`, `.vx-head .quiet`, `#panel .conflict` | Sticky corner, "Berechnung anzeigen", and the rule-conflict box |
| `footer`, `#sheet-body`, `#read` | Page end, evidence sheet content, and the quoted question |
| `[data-lang=de]`, `[data-lang=fr]`, `[data-lang=en]` | Language switcher buttons |

## Run the reference and checks

1. Start the engine on `127.0.0.1:8000` from a checkout of branch `task/2-engine` (the server sends `Access-Control-Allow-Origin: *`):

```sh
cd backend && DATAPACK_DIR=<path to GSK_Data_pack> python3 -m navigator.server --port 8000
```

2. Serve the reference page and open `http://localhost:5179/?q=<question>`. Pass `?api=<url>` to point the page at another engine:

```sh
python3 -m http.server 5179 --directory design/proto
```

3. Run `check.py`, `calm.py`, and `axe.py` against the reference URL or against the frontend branch dev server URL:

```sh
<python with playwright> design/tools/check.py http://localhost:5179/
<python with playwright> design/tools/calm.py http://localhost:5179/
<python with playwright> design/tools/axe.py http://localhost:5179/
```

## API used by the screen

- `GET /api/meta`: Returns cantons, vaccines, condition codes with labels, languages, and sources.
- `POST /api/decide`: Returns the four verdicts per vaccine (each with value, rule id, reason, and citations), status, next due date, calculation, conflicts, and one question with options. Per-answer change counts are computed by calling `/api/decide` once per option and diffing the four verdict values per vaccine.
- `POST /api/ask` (`{question, language?, patient?, vaccines?}`): Reads a typed question into facts with an evidence span per fact. It is served by the engine on `task/2-engine` but is not yet in `contracts/openapi.yaml` (v0.3 on `task/contract`); the backend owner adds it in the next contract version.

## Excluded on purpose

This design omits the GSK logo, the Swiss emblem, gradients, glass effects, chat bubbles, sparkle icons, pills, rows of rounded shadow cards, uppercase mono eyebrows, and a marketing hero. The safest answer is never pre-highlighted. `"Keine davon"` looks like every other option.

## How the direction was chosen

Two directions were built independently (a rendered screen and a generated concept frame) and compared blind on the same case against the GSK brief. The concept won on one point: the change and its source read as one event on a projector. The working screen kept unknown facts as `"?"`, per-answer change counts, the words read from the question, and the old value on every changed cell. Version 3 then removed what made version 2 dense, measured with `calm.py`.
