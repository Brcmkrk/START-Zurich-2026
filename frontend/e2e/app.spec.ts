/// <reference lib="dom" />
/**
 * End-to-end flows for VaxGuide CH (STEP 1 #31 and STEP 2 #44). Runs against `vite preview` (playwright.config.ts),
 * so build first:   npm run build && npm run e2e
 *
 * No backend is needed: `/api/**` is answered with the contract examples (contracts/examples/*.json), refused, or
 * answered with an error, per test. Every visible text is looked up in src/i18n/locales/*.json. Booklet images are
 * tiny PNGs generated here; the demonstration booklets come from the app's own synthetic fixtures.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Request } from '@playwright/test';
import {
  age,
  addManualRecord,
  answer,
  answerEssential,
  birthDate,
  BLUE,
  browserState,
  cantonInput,
  cantonValue,
  clearAssessment,
  completeness,
  DECIDE,
  escapeRe,
  ESSENTIAL,
  expandRow,
  fillMinimal,
  goTo,
  group,
  h1,
  historyMode,
  image,
  labelRe,
  LANGUAGE_BUTTON,
  loadDemo,
  LOCALES,
  longDate,
  mockApi,
  noBackend,
  noHorizontalScroll,
  pagesList,
  pickCanton,
  png,
  recordRow,
  RECORDING,
  RED,
  resultCard,
  step,
  submit,
  submitButton,
  switchLanguage,
  tr,
  uploadImages,
  openForm,
} from './support';

// ---------------------------------------------------------------------------------------------------------------
// STEP 1 flows, on the STEP 2 form
// ---------------------------------------------------------------------------------------------------------------

test.describe('VaxGuide CH: shell and STEP 1 flows', () => {
  test('opens on the assessment in German: five numbered sections, nothing preselected', async ({ page }) => {
    await openForm(page);
    await expect(h1(page, 'de-CH', 'assessment.title')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
    await expect(page.getByRole('button', { name: LANGUAGE_BUTTON['de-CH'] })).toHaveAttribute('aria-pressed', 'true');
    for (const [n, key] of [
      [1, 'history'],
      [2, 'review'],
      [3, 'patient'],
      [4, 'safety'],
      [5, 'final'],
    ] as const) {
      await expect(step(page, n).getByRole('heading', { level: 2 })).toContainText(tr('de-CH', `steps.${key}.title`));
    }
    await expect(cantonInput(page, 'de-CH')).toHaveValue('');
    // Never preselected: no history choice, no safety answer.
    await expect(step(page, 1).getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(step(page, 4).getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(submitButton(page, 'de-CH')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('sections collapse and reopen without losing entries', async ({ page }) => {
    await openForm(page);
    await pickCanton(page, 'de-CH', 'BE');
    const toggle = step(page, 3).getByRole('heading', { level: 2 }).getByRole('button');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(cantonInput(page, 'de-CH')).toBeHidden();
    await toggle.click();
    await expect(cantonInput(page, 'de-CH')).toHaveValue(cantonValue('de-CH', 'BE'));
  });

  test('Sources → About → back keeps the entered values', async ({ page }) => {
    await mockApi(page);
    await openForm(page);
    await pickCanton(page, 'de-CH', 'BE');
    await birthDate(page, 'de-CH').fill('1971-03-14');
    await historyMode(page, 'de-CH', 'manual');
    await addManualRecord(page, 'de-CH', { category: 'influenza', precision: 'exact', date: '15.10.2025' });

    await goTo(page, 'de-CH', 'sources');
    await expect(h1(page, 'de-CH', 'sources.title')).toBeFocused();
    await goTo(page, 'de-CH', 'about');
    await expect(h1(page, 'de-CH', 'about.title')).toBeVisible();
    await goTo(page, 'de-CH', 'assessment');

    await expect(cantonInput(page, 'de-CH')).toHaveValue(cantonValue('de-CH', 'BE'));
    await expect(birthDate(page, 'de-CH')).toHaveValue('1971-03-14');
    await expect(recordRow(page, 1, '15.10.2025')).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
  });

  test('validation errors appear on submit, follow the language, and nothing is sent', async ({ page }) => {
    const api = await mockApi(page);
    await openForm(page);
    await submit(page, 'de-CH');

    for (const key of ['validation.cantonRequired', 'validation.ageOrBirthDate', 'validation.historyStatusRequired']) {
      await expect(page.getByText(tr('de-CH', key)).first()).toBeVisible();
    }
    await expect(step(page, 4).getByText(tr('de-CH', 'validation.answerRequired')).first()).toBeVisible();
    await expect(cantonInput(page, 'de-CH')).toHaveAttribute('aria-invalid', 'true');
    expect(api.decide).toHaveLength(0);

    await switchLanguage(page, 'fr-CH');
    await expect(page.getByText(tr('fr-CH', 'validation.cantonRequired')).first()).toBeVisible();
    await expect(page.getByText(tr('de-CH', 'validation.cantonRequired'))).toHaveCount(0);

    await age(page, 'fr-CH').fill('121');
    await submit(page, 'fr-CH');
    await expect(page.getByText(tr('fr-CH', 'validation.ageRange')).first()).toBeVisible();
    expect(api.decide).toHaveLength(0);
  });

  test('shows the engine verdicts with sources, calculation and the decisive question; answering re-asks the engine', async ({
    page,
  }) => {
    const api = await mockApi(page);
    await openForm(page);
    await fillMinimal(page, 'de-CH');

    const firstDecide = page.waitForRequest((r) => r.url().endsWith('/api/decide') && r.method() === 'POST');
    await submit(page, 'de-CH');
    await firstDecide;

    const first = api.decide[0]!;
    expect(first.today).toBe('2026-12-05');
    expect(first.language).toBe('de');
    expect(first.patient.canton).toBe('ZH');
    expect(first.patient.birth_date).toBe('1971-03-14');
    // "Unknown" is sent as null so the engine asks instead of guessing.
    expect(first.patient.immunodeficiency ?? null).toBeNull();
    expect(first.patient.pregnant ?? null).toBeNull();
    expect(first.patient.vaccination_record_available ?? null).toBeNull();

    // One collapsed row per vaccine with the engine's status; opening it shows every dimension on its own.
    for (const vaccine of DECIDE.vaccines) {
      const card = resultCard(page, vaccine.label ?? vaccine.vaccine);
      await expect(card).toBeVisible();
      await expect(card.getByRole('heading', { level: 3 }).getByRole('button')).toHaveAttribute('aria-expanded', 'false');
      if (vaccine.status) await expect(card.getByText(tr('de-CH', `presentation.status.${vaccine.status}`), { exact: true }).first()).toBeVisible();
      await expandRow(card);
      const cells: [label: string, valueKey: string][] = [
        [tr('de-CH', 'results.dimension.recommendation'), `presentation.recommendation.${vaccine.recommended.value}`],
        [tr('de-CH', 'results.dimension.pharmacy'), `presentation.pharmacy.${vaccine.pharmacy.value}`],
        [tr('de-CH', 'results.coverage.todayLabel', { date: longDate('de-CH', '2026-12-05') }), `presentation.coverage.${vaccine.coverage.today.value}`],
        [tr('de-CH', 'results.coverage.from2027Label'), `presentation.coverage.${vaccine.coverage.from_2027_01_01.value}`],
      ];
      for (const [label, valueKey] of cells) {
        // The label may carry the dimension letter (A-D) in front of it.
        await expect(card.getByText(new RegExp(`^[A-D]?${escapeRe(label)}$`)).first()).toBeVisible();
        await expect(card.getByText(tr('de-CH', valueKey), { exact: true }).first()).toBeVisible();
      }
    }

    // "Show sources" opens the drawer with the verbatim passage; Esc closes it and focus returns.
    const flu = DECIDE.vaccines.find((v) => v.recommended.citations.length > 0)!;
    const fluName = flu.label ?? flu.vaccine;
    const fluCard = resultCard(page, fluName);
    const citation = flu.recommended.citations[0]!;
    const showSources = fluCard.getByRole('button', {
      name: new RegExp(`${escapeRe(`: ${tr('de-CH', 'results.dimension.recommendation')}`)}$`),
    });
    await showSources.click();
    const drawer = page.getByRole('dialog', { name: tr('de-CH', 'results.drawerTitle', { vaccine: fluName }) });
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('blockquote').filter({ hasText: citation.quote.slice(0, 40) }).first()).toBeVisible();
    if (citation.url) {
      const link = drawer.getByRole('link', { name: labelRe('de-CH', 'evidence.openSource') }).first();
      await expect(link).toHaveAttribute('href', citation.url);
      await expect(link).toHaveAttribute('rel', /noopener/);
      await expect(link).toHaveAttribute('target', '_blank');
    }
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(showSources).toBeFocused();

    await fluCard.getByRole('button', { name: tr('de-CH', 'results.showCalculation') }).click();
    await expect(fluCard.getByText(flu.calculation[0]!.step, { exact: false })).toBeVisible();

    const question = DECIDE.question!;
    const prompt = page.getByRole('region', { name: tr('de-CH', 'followUp.title') });
    await expect(prompt.getByText(question.text)).toBeVisible();
    const choice = question.options.find((o) => o.value === 'moderate') ?? question.options[0]!;
    const secondDecide = page.waitForRequest((r) => r.url().endsWith('/api/decide') && r.method() === 'POST');
    await prompt.getByRole('button', { name: choice.label, exact: true }).click();
    await secondDecide;
    expect(api.decide).toHaveLength(2);
    const second = api.decide[1]!;
    expect(second.patient[question.field]).toBe(choice.value);
    expect(second.patient.canton).toBe('ZH');
  });

  test('without a backend: says so honestly, keeps the entries and offers the recorded demo, labelled', async ({ page }) => {
    await noBackend(page);
    await openForm(page);
    await fillMinimal(page, 'de-CH', { ageYears: '55' });
    await submit(page, 'de-CH');

    await expect(page.getByText(tr('de-CH', 'results.notConnectedTitle'))).toBeVisible();
    await expect(step(page, 5).getByText(tr('de-CH', 'review.serviceUnavailableTitle'))).toBeVisible();
    await expect(age(page, 'de-CH')).toHaveValue('55');
    await expect(page.getByRole('article')).toHaveCount(0); // no fabricated result

    await page.getByRole('button', { name: tr('de-CH', 'replay.show') }).click();
    await expect(page.getByText(tr('de-CH', 'replay.badge'), { exact: true }).first()).toBeVisible();
    const recorded = RECORDING.vaccines[0]!;
    await expect(resultCard(page, recorded.label ?? recorded.vaccine)).toBeVisible();
  });

  test('Clear assessment asks first: Cancel and Esc keep everything, Delete empties the form', async ({ page }) => {
    await openForm(page);
    await pickCanton(page, 'de-CH', 'ZH');
    await age(page, 'de-CH').fill('55');

    const clear = page.getByRole('button', { name: tr('de-CH', 'assessment.clear'), exact: true });
    const dialog = page.getByRole('dialog', { name: tr('de-CH', 'assessment.clearDialog.title') });
    await clear.click();
    await expect(dialog).toContainText(tr('de-CH', 'assessment.clearDialog.body'));
    await dialog.getByRole('button', { name: tr('de-CH', 'assessment.clearDialog.cancel'), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(clear).toBeFocused();
    await expect(age(page, 'de-CH')).toHaveValue('55');

    await clear.click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(age(page, 'de-CH')).toHaveValue('55');

    await clearAssessment(page, 'de-CH');
    await expect(cantonInput(page, 'de-CH')).toHaveValue('');
    await expect(age(page, 'de-CH')).toHaveValue('');
  });

  test('keyboard: Tab reaches the skip link first, it is visible and moves focus to the content', async ({ page }) => {
    // a fresh load, before anything is clicked: the skip link is the first stop on whichever view is the landing
    await page.goto('/');
    await expect(page.getByRole('navigation').first()).toBeVisible();
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: tr('de-CH', 'app.skipToContent') });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    const focusStyle = await skip.evaluate((el) => {
      const s = window.getComputedStyle(el);
      return { outline: s.outlineStyle, outlineWidth: s.outlineWidth, shadow: s.boxShadow };
    });
    const hasRing =
      (focusStyle.outline !== 'none' && focusStyle.outlineWidth !== '0px') || (focusStyle.shadow && focusStyle.shadow !== 'none');
    expect(hasRing, `focus indicator on skip link: ${JSON.stringify(focusStyle)}`).toBeTruthy();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
    await page.keyboard.press('Tab');
    const inMain = await page.evaluate(() => document.getElementById('main')?.contains(document.activeElement) ?? false);
    expect(inMain).toBe(true);
  });

  test('canton picker: search by French name or code with the keyboard, no preselection', async ({ page }) => {
    await openForm(page);
    await switchLanguage(page, 'fr-CH');
    const input = cantonInput(page, 'fr-CH');
    await input.fill('Genè');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue(cantonValue('fr-CH', 'GE'));
    await input.fill('vs');
    await expect(page.getByRole('option', { name: /VS$/ })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// STEP 2 (§17)
// ---------------------------------------------------------------------------------------------------------------

test.describe('VaxGuide CH: STEP 2 assessment workflow', () => {
  test('manual record entry: empty state, add, shown as entered manually and verified', async ({ page }) => {
    await openForm(page);
    await historyMode(page, 'de-CH', 'manual');
    await expect(step(page, 1).getByText(tr('de-CH', 'records.empty'))).toBeVisible();

    await addManualRecord(page, 'de-CH', { category: 'influenza', precision: 'exact', date: '15.10.2025', name: 'Grippe' });
    const row = recordRow(page, 1, '15.10.2025');
    await expect(row).toContainText('Grippe');
    await expect(row).toContainText(tr('de-CH', 'records.origin.manual'));
    await expect(row).toContainText(tr('de-CH', 'verification.verified'));
    await expect(step(page, 1).getByText(tr('de-CH', 'records.empty'))).toHaveCount(0);
    // The same record is listed for review in section 2.
    await expect(recordRow(page, 2, '15.10.2025')).toBeVisible();
  });

  test('year-only date: "1977" stays 1977 in the table and the review, and is never sent as a full date', async ({ page }) => {
    const api = await mockApi(page);
    await openForm(page);
    await fillMinimal(page, 'de-CH');
    await historyMode(page, 'de-CH', 'manual');
    await addManualRecord(page, 'de-CH', { category: 'dtap_booster', precision: 'year', date: '1977', name: 'Tetanus' });

    const row = recordRow(page, 1, 'Tetanus');
    await expect(row).toContainText('1977');
    await expect(row).toContainText(tr('de-CH', 'datePrecision.year'));
    await expect(row).not.toContainText('01.01.1977');

    const review = step(page, 5);
    // Unknown safety answers are listed too, so the count is not fixed: match the title without its number.
    await review.locator('summary').filter({ hasText: tr('de-CH', 'review.unsentTitle', { count: 4 }).replace(/^4\s*/, '') }).click();
    await expect(review.getByRole('listitem').filter({ hasText: '1977' })).toContainText(
      tr('de-CH', 'unsent.reason.date_not_exact'),
    );

    await submit(page, 'de-CH');
    await expect.poll(() => api.decide.length).toBe(1);
    const sent = JSON.stringify(api.decide[0]!.patient.history ?? []);
    expect(sent).not.toContain('1977');
  });

  test('multiple images and duplicate detection: same bytes under two names are flagged, not removed', async ({ page }) => {
    await openForm(page);
    await historyMode(page, 'de-CH', 'upload');
    await uploadImages(page, 'de-CH', [image('seite-1.png', RED), image('seite-2.png', BLUE), image('kopie.png', RED)]);

    await expect(pagesList(page, 'de-CH', 3)).toBeVisible();
    const warning = step(page, 1).getByText(tr('de-CH', 'upload.duplicate', { page: 1 }));
    await expect(warning).toBeVisible();
    await expect(pagesList(page, 'de-CH', 3)).toBeVisible(); // still three: nothing removed silently

    await step(page, 1).getByRole('button', { name: tr('de-CH', 'upload.duplicateRemove', { page: 3 }) }).click();
    await expect(pagesList(page, 'de-CH', 2)).toBeVisible();
    await expect(warning).toHaveCount(0);
  });

  test('upload failure: the reader answers 503, nothing synthetic appears until the demo is chosen explicitly', async ({ page }) => {
    await mockApi(page); // /api/booklet/read -> 503
    await openForm(page);
    await historyMode(page, 'de-CH', 'upload');
    await uploadImages(page, 'de-CH', [image('seite-1.png', RED)]);
    await step(page, 1).getByRole('button', { name: tr('de-CH', 'extraction.read'), exact: true }).click();

    await expect(step(page, 1).getByRole('alert').getByText(tr('de-CH', 'extraction.failedTitle'))).toBeVisible();
    await expect(step(page, 1).getByText(tr('de-CH', 'extraction.unavailable'))).toBeVisible();
    await expect(step(page, 2).getByText(tr('de-CH', 'steps.review.nothing'))).toBeVisible();
    await expect(page.getByText(tr('de-CH', 'extraction.demoDoneTitle'))).toHaveCount(0);

    await loadDemo(page, 'de-CH', 'D');
    await expect(step(page, 2).getByRole('row').filter({ hasText: 'Encepur' })).toHaveCount(2);
    await expect(step(page, 2).getByText(tr('de-CH', 'records.demoBadge')).first()).toBeVisible();
  });

  test('combination vaccine: one record keeps the original wording and several antigens (scenario A)', async ({ page }) => {
    await openForm(page);
    await loadDemo(page, 'de-CH', 'A');
    const row = recordRow(page, 2, '14.03.1972');
    await expect(row).toContainText('DiTePer + Polio');
    for (const antigen of ['diphtheria', 'tetanus', 'pertussis', 'polio']) {
      await expect(row).toContainText(tr('de-CH', `antigen.${antigen}`));
    }
    // A different entry stays a different record with its own components.
    await expect(recordRow(page, 2, 'Boostrix')).not.toContainText(tr('de-CH', 'antigen.polio'));
  });

  test('editable records: confirm one, correct another; the automatic marker turns into pharmacist-confirmed', async ({ page }) => {
    await openForm(page);
    await loadDemo(page, 'de-CH', 'A');
    const s2 = step(page, 2);
    await expect(s2.getByText(tr('de-CH', 'records.summary', { total: 4, verified: 0, open: 4 }))).toBeVisible();

    const dt = recordRow(page, 2, '03.05.1988');
    await expect(dt).toContainText(tr('de-CH', 'records.origin.automatic'));
    await s2.getByRole('button', { name: tr('de-CH', 'records.actions.confirmLabel', { record: 'dT, 03.05.1988' }) }).click();
    await expect(dt).toContainText(tr('de-CH', 'records.origin.confirmed'));
    await expect(dt).toContainText(tr('de-CH', 'verification.verified'));

    await s2.getByRole('button', { name: tr('de-CH', 'records.actions.editLabel', { record: 'Boostrix, 11.11.2009' }) }).click();
    const editor = s2.getByRole('group', { name: tr('de-CH', 'records.editor.editTitle') });
    await editor.getByLabel(labelRe('de-CH', 'records.editor.dose')).fill('1');
    await editor.getByRole('button', { name: tr('de-CH', 'records.editor.save'), exact: true }).click();
    const boostrix = recordRow(page, 2, 'Boostrix');
    await expect(boostrix).toContainText(tr('de-CH', 'records.origin.confirmed'));
    await expect(boostrix).toContainText(tr('de-CH', 'verification.verified'));
    await expect(s2.getByText(tr('de-CH', 'records.summary', { total: 4, verified: 2, open: 2 }))).toBeVisible();
  });

  test('unknown safety answers: unanswered differs from Unknown, and Unknown may be submitted', async ({ page }) => {
    const api = await mockApi(page);
    await openForm(page);
    await historyMode(page, 'de-CH', 'unavailable');
    await completeness(page, 'de-CH', 'unknown');
    await pickCanton(page, 'de-CH', 'ZH');
    await age(page, 'de-CH').fill('67');

    const pregnancy = group(step(page, 4), tr('de-CH', 'safety.q.pregnancy'));
    await expect(pregnancy.getByText(tr('de-CH', 'safety.notAnswered'))).toBeVisible();
    await expect(pregnancy.getByRole('radio', { checked: true })).toHaveCount(0);

    await submit(page, 'de-CH'); // unanswered blocks: the pharmacist must say something, Unknown counts
    await expect(step(page, 4).getByText(tr('de-CH', 'validation.answerRequired')).first()).toBeVisible();
    expect(api.decide).toHaveLength(0);

    await answer(page, 'de-CH', 'pregnancy', 'no');
    for (const id of ESSENTIAL.slice(1)) await answer(page, 'de-CH', id, 'unknown');
    await expect(pregnancy.getByText(tr('de-CH', 'safety.notAnswered'))).toHaveCount(0);

    await submit(page, 'de-CH');
    await expect.poll(() => api.decide.length).toBe(1);
    const patient = api.decide[0]!.patient;
    expect(patient.pregnant).toBe(false);
    expect(patient.immunodeficiency ?? null).toBeNull();
    expect(patient.age_years).toBe(67);
  });

  test('language switch DE → FR → EN keeps records, answers, verification states and images', async ({ page }) => {
    await openForm(page);
    await loadDemo(page, 'de-CH', 'A');
    await uploadImages(page, 'de-CH', [image('seite-1.png', RED), image('seite-2.png', BLUE)]);
    await step(page, 2)
      .getByRole('button', { name: tr('de-CH', 'records.actions.confirmLabel', { record: 'dT, 03.05.1988' }) })
      .click();
    await pickCanton(page, 'de-CH', 'VD');
    await age(page, 'de-CH').fill('48');
    await answer(page, 'de-CH', 'pregnancy', 'no');
    await answer(page, 'de-CH', 'allergies', 'unknown');

    for (const locale of ['fr-CH', 'en-CH', 'de-CH'] as const) {
      await switchLanguage(page, locale);
      await expect(h1(page, locale, 'assessment.title')).toBeVisible();
      await expect(cantonInput(page, locale)).toHaveValue(cantonValue(locale, 'VD'));
      await expect(age(page, locale)).toHaveValue('48');
      await expect(pagesList(page, locale, 2)).toBeVisible();
      await expect(step(page, 2).getByText(tr(locale, 'records.summary', { total: 4, verified: 1, open: 3 }))).toBeVisible();
      const dt = recordRow(page, 2, '03.05.1988');
      await expect(dt).toContainText(tr(locale, 'verification.verified'));
      await expect(dt).toContainText(tr(locale, 'records.origin.confirmed'));
      await expect(recordRow(page, 2, 'DiTePer + Polio').first()).toContainText(tr(locale, 'verification.needs_review'));
      await expect(
        group(step(page, 4), tr(locale, 'safety.q.pregnancy')).getByRole('radio', { name: tr(locale, 'safety.answer.no'), exact: true }),
      ).toBeChecked();
      await expect(
        group(step(page, 4), tr(locale, 'safety.q.allergies')).getByRole('radio', { name: tr(locale, 'safety.answer.unknown'), exact: true }),
      ).toBeChecked();
    }
  });

  test('clearing: everything is gone and a late answer to an aborted request never appears', async ({ page }) => {
    await mockApi(page, { decideDelayMs: 1500 });
    await openForm(page);
    await fillMinimal(page, 'de-CH');
    await historyMode(page, 'de-CH', 'upload');
    await uploadImages(page, 'de-CH', [image('seite-1.png', RED)]);
    await loadDemo(page, 'de-CH', 'C');

    const sent = page.waitForRequest((r) => r.url().endsWith('/api/decide') && r.method() === 'POST');
    await submit(page, 'de-CH');
    await sent;
    await clearAssessment(page, 'de-CH');

    await page.waitForTimeout(2200); // longer than the delayed answer
    await expect(page.getByRole('article')).toHaveCount(0);
    await expect(page.getByText(tr('de-CH', 'results.empty'))).toBeVisible();
    await expect(cantonInput(page, 'de-CH')).toHaveValue('');
    await expect(birthDate(page, 'de-CH')).toHaveValue('');
    await expect(step(page, 1).getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(step(page, 2).getByText(tr('de-CH', 'steps.review.nothing'))).toBeVisible();
    await expect(step(page, 4).getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(page.getByText('Penicillin?')).toHaveCount(0);
  });

  test('uncertain allergy note (scenario C) is shown verbatim and never answers the question', async ({ page }) => {
    await openForm(page);
    await loadDemo(page, 'de-CH', 'C');
    const s4 = step(page, 4);
    await expect(s4.getByText('Penicillin?', { exact: false }).first()).toBeVisible();
    const allergies = group(s4, tr('de-CH', 'safety.q.allergies'));
    await expect(allergies.getByRole('radio', { checked: true })).toHaveCount(0);
  });

  test('responsive: no horizontal scrolling with records, editor, results and every language', async ({ page }) => {
    await mockApi(page);
    await openForm(page);
    await noHorizontalScroll(page, 'assessment (empty)');
    await loadDemo(page, 'de-CH', 'E');
    await noHorizontalScroll(page, 'records (scenario E)');
    await step(page, 2).getByRole('button', { name: labelRe('de-CH', 'records.actions.editLabel', { record: '' }) }).first().click();
    await noHorizontalScroll(page, 'record editor open');
    await step(page, 2).getByRole('button', { name: tr('de-CH', 'records.editor.cancel'), exact: true }).click();
    await step(page, 2).getByRole('button', { name: labelRe('de-CH', 'records.actions.detailsLabel', { record: '' }) }).first().click();
    await noHorizontalScroll(page, 'record details open');

    await pickCanton(page, 'de-CH', 'ZH');
    await birthDate(page, 'de-CH').fill('1971-03-14');
    await completeness(page, 'de-CH', 'partial');
    await answerEssential(page, 'de-CH', 'unknown');
    await submit(page, 'de-CH');
    await expect(resultCard(page, DECIDE.vaccines[0]!.label ?? DECIDE.vaccines[0]!.vaccine)).toBeVisible();
    await noHorizontalScroll(page, 'results');

    for (const locale of ['fr-CH', 'en-CH'] as const) {
      await switchLanguage(page, locale);
      await noHorizontalScroll(page, `assessment (${locale})`);
    }
    await goTo(page, 'en-CH', 'sources');
    await noHorizontalScroll(page, 'sources');
    await goTo(page, 'en-CH', 'about');
    await noHorizontalScroll(page, 'about');
  });

  test('touch targets: every visible control on the assessment page is at least 44 px high', async ({ page }) => {
    await openForm(page);
    await loadDemo(page, 'de-CH', 'A');
    const small = await page.evaluate(() => {
      const offenders: string[] = [];
      const controls = document.querySelectorAll<HTMLElement>(
        '#main button, #main select, #main input:not([type=radio]):not([type=checkbox]):not([type=file]), #main [role=combobox], #main summary',
      );
      const labels = Array.from(document.querySelectorAll<HTMLInputElement>('#main input[type=radio], #main input[type=checkbox]'))
        .map((i) => i.closest('label'))
        .filter((l): l is HTMLLabelElement => l !== null);
      for (const el of [...Array.from(controls), ...labels]) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue; // hidden
        if (r.height < 43.5) offenders.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}" ${Math.round(r.height)}px`);
      }
      return offenders;
    });
    expect(small).toEqual([]);
  });

  for (const locale of LOCALES) {
    test(`accessibility (axe, WCAG 2.1 AA): assessment page with records in ${locale}`, async ({ page }) => {
      await openForm(page);
      if (locale !== 'de-CH') await switchLanguage(page, locale);
      await loadDemo(page, locale, 'A');
      await step(page, 2).getByRole('button', { name: labelRe(locale, 'records.actions.detailsLabel', { record: '' }) }).first().click();
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const summary = results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
      expect(summary).toEqual([]);
    });
  }

  test('privacy: after a full STEP 2 flow only the language is stored, the URL stays bare, nothing leaves localhost', async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on('request', (r: Request) => requests.push(r.url()));
    await page.context().clearCookies();
    await mockApi(page);

    await openForm(page);
    const historyAtStart = await page.evaluate(() => window.history.length);
    await fillMinimal(page, 'de-CH');
    await historyMode(page, 'de-CH', 'upload');
    await uploadImages(page, 'de-CH', [image('seite-1.png', RED)]);
    await loadDemo(page, 'de-CH', 'B');
    await submit(page, 'de-CH');
    await expect(resultCard(page, DECIDE.vaccines[0]!.label ?? DECIDE.vaccines[0]!.vaccine)).toBeVisible();
    await switchLanguage(page, 'fr-CH');
    await goTo(page, 'fr-CH', 'sources');
    await goTo(page, 'fr-CH', 'assessment');
    await clearAssessment(page, 'fr-CH');

    const state = await browserState(page);
    expect(state.localKeys).toEqual(['vaxguide.language']);
    expect(await page.evaluate(() => window.localStorage.getItem('vaxguide.language'))).toBe('fr-CH');
    expect(state.sessionLength).toBe(0);
    expect(state.search).toBe('');
    expect(state.hash).toBe('');
    expect(state.cookie).toBe('');
    expect(await page.evaluate(() => window.history.length)).toBe(historyAtStart);
    const databases = await page.evaluate(async () => ((await indexedDB.databases?.()) ?? []).length);
    expect(databases).toBe(0);

    const external = requests.filter((url) => {
      const { protocol, hostname } = new URL(url);
      if (protocol === 'data:' || protocol === 'blob:') return false;
      return hostname !== 'localhost' && hostname !== '127.0.0.1';
    });
    expect(external).toEqual([]);
  });
});
