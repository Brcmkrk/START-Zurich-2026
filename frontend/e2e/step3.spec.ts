/// <reference lib="dom" />
/**
 * STEP 3 (#57) end-to-end scenarios: clinical results, evidence, calculation, conflicts, lifecycle and the patient
 * explanation. /api/decide is answered with real engine answers recorded earlier
 * (src/features/results/fixtures/recorded, README there: engine commit, data pack, request per file), so these
 * tests show how the frontend presents what the engine said. They do not test the engine; e2e/live.spec.ts does
 * one real round trip when LIVE_API=1.
 *
 * Build first (playwright.config.ts serves the production build):   npm run build && npx playwright test
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addManualRecord,
  age,
  answer,
  choose,
  escapeRe,
  expandRow,
  fillMinimal,
  formatDate,
  historyMode,
  labelRe,
  loadDemo,
  longDate,
  noHorizontalScroll,
  pickCanton,
  pickVaccine,
  recordRow,
  recorded,
  resultCard,
  resultsArea,
  routeEngine,
  step,
  submit,
  switchLanguage,
  tr,
  type Locale,
  type RecordedDecision,
  type RecordedVaccine,
  openForm,
} from './support';

const LANG_TO_LOCALE = { de: 'de-CH', fr: 'fr-CH', en: 'en-CH' } as const;

/** The vaccine's name as the row shows it: the engine's label, else the UI dictionary. */
const nameOf = (locale: Locale, v: RecordedVaccine) => v.label ?? tr(locale, `vaccines.${v.vaccine}`);

/** The "Show sources" button of one dimension inside a row (its accessible name ends with the dimension label). */
const sourcesButton = (card: Locator, dimensionLabel: string) =>
  card.getByRole('button', { name: new RegExp(`${escapeRe(`: ${dimensionLabel}`)}$`) });

const drawerFor = (page: Page, locale: Locale, vaccineName: string) =>
  page.getByRole('dialog', { name: tr(locale, 'results.drawerTitle', { vaccine: vaccineName }) });

/** A summary count: the number under the tile's label. */
const summaryCount = (page: Page, locale: Locale, bucket: 'action_needed' | 'up_to_date' | 'needs_review') =>
  resultsArea(page)
    .getByRole('region', { name: tr(locale, 'results.summary.title') })
    .locator('dt', { hasText: tr(locale, `results.summary.${bucket}`) })
    .locator('xpath=following-sibling::dd[1]');

/** Product and brand names that appear in the fixtures' requests or the data pack; none may reach patient text. */
const BRAND_NAMES = ['GSK', 'Shingrix', 'Encepur', 'FSME-Immun', 'Td-pur', 'Boostrix', 'Infanrix', 'pharmaSuisse', 'Pfizer', 'Moderna'];

const MONTHS: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const iso = (y: string, m: string | number, d: string) => `${y}-${String(m).padStart(2, '0')}-${d.padStart(2, '0')}`;

/**
 * The numbers in engine calculation text, with its dates normalised to ISO. The engine writes dates per language
 * ("05.12.2026", "5 Dec 2026", "2026-12-15"); the facts must be the same in every language.
 */
function calcFacts(text: string): string[] {
  const normalised = text
    .replace(/\b(\d{2})\.(\d{2})\.(\d{4})\b/g, (_, d: string, m: string, y: string) => iso(y, m, d))
    .replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{4})\b/g, (_, d: string, mon: string, y: string) =>
      iso(y, MONTHS[mon]!, d),
    );
  return normalised.match(/\d{4}-\d{2}-\d{2}|\d+/g) ?? [];
}

/** Every dd.mm.yyyy date in a text. */
const shortDates = (text: string) => text.match(/\b\d{2}\.\d{2}\.\d{4}\b/g) ?? [];

/** Every date that occurs anywhere in a recorded decision (ISO and the engine's own dd.mm.yyyy), as dd.mm.yyyy. */
function datesIn(decision: RecordedDecision): Set<string> {
  const json = JSON.stringify(decision);
  const iso = (json.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []).map((d) => formatDate('de-CH', d));
  return new Set([...iso, ...shortDates(json)]);
}

async function fill(
  page: Page,
  opts: { canton: string; birth?: string; ageYears?: string; vaccines?: string[]; locale?: Locale },
) {
  const locale = opts.locale ?? 'de-CH';
  await fillMinimal(page, locale, { canton: opts.canton, birth: opts.birth, ageYears: opts.ageYears });
  for (const v of opts.vaccines ?? []) await pickVaccine(page, locale, v);
}

/** Submits and waits until the first vaccine row of `decision` is on screen. */
async function submitAndWait(page: Page, decision: RecordedDecision, locale: Locale = 'de-CH') {
  await submit(page, locale);
  await expect(resultCard(page, nameOf(locale, decision.vaccines[0]!))).toBeVisible();
}

// ---------------------------------------------------------------------------------------------------------------

test.describe('STEP 3: results from recorded engine answers', () => {
  test('1 · TBE 2008: calculation exactly as supplied, sources with the verbatim passage, no invented "overdue"', async ({
    page,
  }) => {
    const decision = recorded('tbe-2008.de.decision.json');
    const tbe = decision.vaccines[0]!;
    const api = await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'BE', birth: '1979-08-23', vaccines: ['tbe'] });
    await submitAndWait(page, decision);
    expect(api.decide[0]!.vaccines).toEqual(['tbe']);

    // Header: ruleset, assessment date and the decision id, all from the engine's answer.
    const area = resultsArea(page);
    await expect(area.getByText(decision.rules_version, { exact: true })).toBeVisible();
    await expect(area.getByText(decision.decision_id, { exact: true })).toBeVisible();

    const card = resultCard(page, tbe.label!);
    // Collapsed: the engine's status and the next date as supplied (2018-05-20, in the past).
    await expect(card.getByText(tr('de-CH', `presentation.status.${tbe.status}`), { exact: true }).first()).toBeVisible();
    await expect(card.locator(`time[datetime="${tbe.next_due}"]`).first()).toBeVisible();
    // The engine did not say "overdue", so the frontend does not either.
    await expect(card.getByText(tr('de-CH', 'results.nextDueView.overdue'))).toHaveCount(0);

    await expandRow(card);
    await card.getByRole('button', { name: tr('de-CH', 'results.showCalculation') }).click();
    const steps = card.getByRole('list', { name: tr('de-CH', 'calculation.stepsLabel') });
    await expect(steps.getByRole('listitem')).toHaveCount(tbe.calculation.length);
    for (const s of tbe.calculation) {
      const item = steps.getByRole('listitem').filter({ hasText: s.step });
      await expect(item).toBeVisible();
      if (s.value) await expect(item).toContainText(s.value);
      // The rule id is no part of the step: it is a technical reference, folded after the calculation.
      if (s.rule_id) await expect(item).not.toContainText(s.rule_id);
    }
    const ruleIds = tbe.calculation.flatMap((s) => (s.rule_id ? [s.rule_id] : []));
    expect(ruleIds.length).toBeGreaterThan(0);
    const calcPanel = card.getByRole('region', { name: tr('de-CH', 'calculation.heading') });
    const fold = calcPanel.locator('details', { hasText: tr('de-CH', 'results.ruleReference.label') });
    for (const id of ruleIds) await expect(fold.getByText(id, { exact: true })).toBeHidden();
    // A native fold: it opens from the keyboard and then shows every step's id, verbatim, with its label.
    await fold.getByText(tr('de-CH', 'results.ruleReference.details'), { exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(fold).toHaveAttribute('open', '');
    for (const id of ruleIds) await expect(fold.getByText(id, { exact: true })).toBeVisible();
    await expect(fold.getByText(tr('de-CH', 'results.ruleReference.hint'))).toBeVisible();

    // Sources of the recommendation: drawer, verbatim passages, page numbers; Esc closes and focus returns.
    const button = sourcesButton(card, tr('de-CH', 'results.dimension.recommendation'));
    await button.click();
    const drawer = drawerFor(page, 'de-CH', tbe.label!);
    await expect(drawer).toBeVisible();
    for (const c of tbe.recommended.citations) {
      await expect(drawer.locator('blockquote').filter({ hasText: c.quote })).toHaveCount(1);
      await expect(drawer.getByRole('article', { name: new RegExp(`^${c.doc_id}: `) }).first()).toBeVisible();
    }
    await expect(drawer.getByText(tr('de-CH', 'evidence.originalText')).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('2 · two TBE doses: both doses are sent, the incomplete series is never shown as up to date', async ({ page }) => {
    const decision = recorded('tbe-two-doses.de.decision.json');
    const tbe = decision.vaccines[0]!;
    const api = await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'BE', birth: '1979-08-23', vaccines: ['tbe'] });
    await historyMode(page, 'de-CH', 'manual');
    await choose(step(page, 1), tr('de-CH', 'history.completenessLegend'), tr('de-CH', 'history.completeness.partial'));
    await addManualRecord(page, 'de-CH', { category: 'tbe', precision: 'exact', date: '2020-04-02', name: 'FSME 1' });
    await addManualRecord(page, 'de-CH', { category: 'tbe', precision: 'exact', date: '2020-05-04', name: 'FSME 2' });
    await submitAndWait(page, decision);

    const sent = (api.decide[0]!.patient.history ?? []) as { vaccine: string; date: string }[];
    expect(sent.filter((d) => d.vaccine === 'tbe').map((d) => d.date).sort()).toEqual(['2020-04-02', '2020-05-04']);

    const card = resultCard(page, tbe.label!);
    await expect(card.getByText(tr('de-CH', `presentation.status.${tbe.status}`), { exact: true }).first()).toBeVisible();
    await expect(card.getByText(tr('de-CH', 'presentation.status.up_to_date'))).toHaveCount(0);
    await expect(summaryCount(page, 'de-CH', 'up_to_date')).toHaveText('0');
    await expect(card.locator(`time[datetime="${tbe.next_due}"]`).first()).toBeVisible();
    await expandRow(card);
    await expect(card.getByText(tr('de-CH', 'results.open')).first()).toBeVisible();
  });

  test('3 · shingles first dose: the next date is the one supplied, no second date is invented', async ({ page }) => {
    const decision = recorded('zoster-first-dose.de.decision.json');
    const hz = decision.vaccines[0]!;
    await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66', vaccines: ['herpes_zoster'] });
    await submitAndWait(page, decision);

    const card = resultCard(page, hz.label!);
    await expect(card.getByText(tr('de-CH', 'presentation.status.due_later'), { exact: true }).first()).toBeVisible();
    await expandRow(card);
    await card.getByRole('button', { name: tr('de-CH', 'results.showCalculation') }).click();
    await expect(card.getByText(tr('de-CH', 'calculation.nextDate', { date: formatDate('de-CH', hz.next_due!) }))).toBeVisible();

    // Every date on the row comes from the engine's answer (or is the assessment date): nothing is computed here.
    const allowed = datesIn(decision);
    allowed.add(formatDate('de-CH', '2027-01-01'));
    const shown = shortDates(await card.innerText());
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((d) => !allowed.has(d))).toEqual([]);
  });

  test('4 · dT 2004 with a year-only 1977 entry: 1977 is kept as written, listed as not sent, never sent', async ({ page }) => {
    const decision = recorded('dt-2004.de.decision.json');
    const dt = decision.vaccines[0]!;
    const api = await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'SG', birth: '1974-11-02', vaccines: ['dtp_booster'] });
    await historyMode(page, 'de-CH', 'manual');
    await addManualRecord(page, 'de-CH', { category: 'dtap_booster', precision: 'exact', date: '2004-09-07', name: 'dT' });
    await addManualRecord(page, 'de-CH', { category: 'dtap_booster', precision: 'year', date: '1977', name: 'Tetanus' });

    const review = step(page, 5);
    await review.locator('summary').filter({ hasText: tr('de-CH', 'review.unsentTitle', { count: 4 }).replace(/^4\s*/, '') }).click();
    await expect(review.getByRole('listitem').filter({ hasText: '1977' })).toContainText(tr('de-CH', 'unsent.reason.date_not_exact'));
    await submitAndWait(page, decision);

    const history = JSON.stringify(api.decide[0]!.patient.history ?? []);
    expect(history).toContain('2004-09-07');
    expect(history).not.toContain('1977');
    const yearOnly = recordRow(page, 1, 'Tetanus').filter({ hasText: '1977' });
    await expect(yearOnly).toHaveCount(1);
    await expect(yearOnly).toContainText(tr('de-CH', 'datePrecision.year'));
    await expect(yearOnly).not.toContainText('01.01.1977');

    const card = resultCard(page, dt.label!);
    await expandRow(card);
    // The engine gave no next date: "not determinable", never a date guessed from the reason sentence.
    await expect(card.getByText(tr('de-CH', 'results.nextDueView.notDeterminable')).first()).toBeVisible();
    await expect(card.getByText(dt.recommended.reason, { exact: true })).toBeVisible();
  });

  test('5 · "Penicillin?" stays visible and uncertain: never sent, never turned into an answer', async ({ page }) => {
    const decision = recorded('allergy-note.de.decision.json');
    const api = await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'AG', birth: '1968-05-01', vaccines: ['influenza', 'tbe'] });
    await loadDemo(page, 'de-CH', 'C');
    await submitAndWait(page, decision);

    const s4 = step(page, 4);
    await expect(s4.getByText('Penicillin?', { exact: false }).first()).toBeVisible();
    const allergies = s4.getByRole('group', { name: labelRe('de-CH', 'safety.q.allergies') });
    await expect(allergies.getByRole('radio', { name: tr('de-CH', 'safety.answer.unknown'), exact: true })).toBeChecked();
    await expect(allergies.getByRole('radio', { name: tr('de-CH', 'safety.answer.yes'), exact: true })).not.toBeChecked();
    expect(JSON.stringify(api.decide[0])).not.toContain('Penicillin');
    await expect(resultsArea(page).getByText('Penicillin')).toHaveCount(0);
  });

  test('6 · NE pneumococcal: the restriction is prominent; no conflict is made up when the engine sends none', async ({
    page,
  }) => {
    const decision = recorded('ne-pneumococcal.de.decision.json');
    const pcv = decision.vaccines[0]!;
    expect(pcv.conflicts ?? []).toEqual([]);
    await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'NE', ageYears: '70', vaccines: ['pneumococcal'] });
    await submitAndWait(page, decision);

    const area = resultsArea(page);
    await expect(area.getByText(tr('de-CH', 'results.safety.restrictionsTitle'), { exact: true })).toBeVisible();
    await expect(area.getByRole('listitem').filter({ hasText: `${pcv.label}:` }).first()).toContainText(
      tr('de-CH', 'presentation.pharmacy.doctor_needed'),
    );
    const card = resultCard(page, pcv.label!);
    await expect(card.getByText(tr('de-CH', 'results.indicator.restriction'))).toBeVisible();
    await expandRow(card);
    await expect(card.getByText(tr('de-CH', 'conflict.title'))).toHaveCount(0);
    await expect(card.getByText(tr('de-CH', 'presentation.medicalOrder.medical_order_required')).first()).toBeVisible();
  });

  test('6b · TI: the engine reports a conflict; both passages, the applied one and its precedence label are shown', async ({
    page,
  }) => {
    const decision = recorded('conflict-ti.de.decision.json');
    const flu = decision.vaccines.find((v) => (v.conflicts ?? []).length > 0)!;
    const conflict = flu.conflicts![0]!;
    await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'TI', ageYears: '70', vaccines: ['influenza', 'pneumococcal'] });
    await submitAndWait(page, decision);

    const card = resultCard(page, flu.label!);
    await expandRow(card);
    const panel = card.getByRole('region', { name: tr('de-CH', 'conflict.title') });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('article', { name: new RegExp(`^${conflict.winner.doc_id}: `) })).toBeVisible();
    await expect(panel.getByRole('article', { name: new RegExp(`^${conflict.loser.doc_id}: `) })).toBeVisible();
    await expect(panel.getByText(tr('de-CH', 'conflict.applied')).first()).toBeVisible();
    await expect(panel.getByText(tr('de-CH', 'conflict.notApplied')).first()).toBeVisible();
    await expect(panel.getByText(tr('de-CH', `conflict.rule.${conflict.precedence_rule}`))).toBeVisible();
    await expect(panel.locator('blockquote').filter({ hasText: conflict.loser.quote.slice(0, 30) }).first()).toBeVisible();
  });

  test('7 · unknown status: missing information and medical-order outcomes, the follow-up question inline', async ({ page }) => {
    const decision = recorded('unknown-status.de.decision.json');
    await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'BE', ageYears: '55' }); // no selection: all eight
    await submitAndWait(page, decision);

    await expect(page.getByRole('article', { name: /./ }).filter({ has: page.getByRole('heading', { level: 3 }) })).toHaveCount(8);
    await expect(summaryCount(page, 'de-CH', 'needs_review')).toHaveText('8');
    await expect(summaryCount(page, 'de-CH', 'up_to_date')).toHaveText('0');

    const followUp = resultsArea(page).getByRole('region', { name: tr('de-CH', 'followUp.title') });
    await expect(followUp).toBeVisible();
    await expect(followUp.getByText(decision.question!.text)).toBeVisible();

    const dtp = decision.vaccines.find((v) => v.vaccine === 'dtp_booster')!;
    const card = resultCard(page, dtp.label!);
    await expandRow(card);
    await expect(card.getByText(tr('de-CH', 'presentation.status.doctor_needed'), { exact: true }).first()).toBeVisible();
    await expect(card.getByText(tr('de-CH', 'presentation.medicalOrder.medical_order_required')).first()).toBeVisible();

    const flu = decision.vaccines.find((v) => v.vaccine === 'influenza')!;
    const fluCard = resultCard(page, flu.label!);
    await expandRow(fluCard);
    await expect(fluCard.getByText(tr('de-CH', 'results.open')).first()).toBeVisible();
  });

  for (const scenario of [
    { file: 'pregnant', canton: 'ZH', ageYears: '32', set: async (page: Page) => answer(page, 'de-CH', 'pregnancy', 'yes') },
    {
      file: 'immunodeficiency-severe',
      canton: 'ZH',
      ageYears: '60',
      set: async (page: Page) => {
        await answer(page, 'de-CH', 'immunodeficiency', 'yes');
        await choose(step(page, 4), tr('de-CH', 'safety.severity.legend'), tr('de-CH', 'safety.severity.severe'));
      },
    },
  ]) {
    test(`8 · ${scenario.file}: every restriction is listed prominently above the details`, async ({ page }) => {
      const decision = recorded(`${scenario.file}.de.decision.json`);
      await routeEngine(page, () => ({ json: decision }));
      await openForm(page);
      await fill(page, { canton: scenario.canton, ageYears: scenario.ageYears });
      await scenario.set(page);
      await submitAndWait(page, decision);

      const area = resultsArea(page);
      await expect(area.getByText(tr('de-CH', 'results.safety.restrictionsTitle'), { exact: true })).toBeVisible();
      const restricted = decision.vaccines.filter((v) => v.pharmacy.value === 'doctor_needed');
      expect(restricted.length).toBeGreaterThan(0);
      for (const v of restricted) {
        await expect(area.getByRole('listitem').filter({ hasText: `${v.label}:` }).first()).toContainText(
          tr('de-CH', 'presentation.pharmacy.doctor_needed'),
        );
      }
      // Never a global green: no vaccine is counted as up to date.
      await expect(summaryCount(page, 'de-CH', 'up_to_date')).toHaveText('0');
    });
  }

  test('9 · assessment date 1 Jan 2027: the engine refuses it (422), the date is marked and no result appears', async ({
    page,
  }) => {
    const error = recorded<unknown>('date-2027.de.error.json');
    const api = await routeEngine(page, () => ({ status: 422, json: error }));
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66', vaccines: ['herpes_zoster'] });
    await step(page, 3)
      .getByRole('button', { name: tr('de-CH', 'patient.assessmentDate.demoDate', { date: formatDate('de-CH', '2027-01-01') }) })
      .click();
    await expect(step(page, 3).getByText(tr('de-CH', 'patient.assessmentDate.demoDateLimit', { date: longDate('de-CH', '2026-12-05') }))).toBeVisible();
    await submit(page, 'de-CH');

    await expect(resultsArea(page).getByText(tr('de-CH', 'results.lifecycle.unsupportedDateTitle'))).toBeVisible();
    expect(api.decide[0]!.today).toBe('2027-01-01');
    await expect(page.getByRole('article')).toHaveCount(0);
    await expect(page.getByText(tr('de-CH', 'results.lifecycle.unsupportedDateField')).first()).toBeVisible();
    // The engine's own English message is never shown.
    await expect(page.getByText('This prototype evaluates')).toHaveCount(0);
  });

  test('10 · DE, FR and EN answers keep the same values, dates, rule ids, source ids and calculation numbers', async ({
    page,
  }) => {
    const byLang = {
      de: recorded('zoster-first-dose.de.decision.json'),
      fr: recorded('zoster-first-dose.fr.decision.json'),
      en: recorded('zoster-first-dose.en.decision.json'),
    };
    const api = await routeEngine(page, (body) => ({ json: byLang[body.language as 'de' | 'fr' | 'en'] }));
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66', vaccines: ['herpes_zoster'] });
    await submitAndWait(page, byLang.de);

    const snapshots: Record<string, unknown>[] = [];
    for (const lang of ['de', 'fr', 'en'] as const) {
      const locale = LANG_TO_LOCALE[lang];
      const v = byLang[lang].vaccines[0]!;
      if (lang !== 'de') {
        await switchLanguage(page, locale);
        await expect.poll(() => api.decide.at(-1)?.language).toBe(lang);
      }
      const card = resultCard(page, nameOf(locale, v));
      await expect(card).toBeVisible();
      await expandRow(card);
      // The labels shown are those of the engine's values (the same enum values in every language).
      for (const [key, value] of [
        ['status', v.status],
        ['recommendation', v.recommended.value],
        ['pharmacy', v.pharmacy.value],
        ['coverage', v.coverage.today.value],
      ] as const) {
        await expect(card.getByText(tr(locale, `presentation.${key}.${value}`), { exact: true }).first()).toBeVisible();
      }
      const toggle = card.getByRole('button', { name: tr(locale, 'results.showCalculation') });
      if (await toggle.isVisible()) await toggle.click();
      const steps = card.getByRole('list', { name: tr(locale, 'calculation.stepsLabel') });
      await expect(steps).toBeVisible();
      const calcNumbers = calcFacts(await steps.innerText());
      const dates = await card.locator('time[datetime]').evaluateAll((els) => els.map((e) => e.getAttribute('datetime')));
      const rules = [v.recommended, v.pharmacy, v.coverage.today, v.coverage.from_2027_01_01].map((x) => x.rule_id);
      // The rule ids sit in "Technical details" folds after each reason and its sources: open them, then read them.
      const closed = card.locator('details:not([open]) > summary', { hasText: tr(locale, 'results.ruleReference.details') });
      while ((await closed.count()) > 0) await closed.first().click();
      for (const rule of rules) await expect(card.getByText(rule, { exact: true }).first()).toBeVisible();

      await sourcesButton(card, tr(locale, 'results.dimension.recommendation')).click();
      const drawer = drawerFor(page, locale, nameOf(locale, v));
      await expect(drawer).toBeVisible();
      const sourceIds = await drawer
        .getByRole('article')
        .evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').split(':')[0]));
      // The cited (original) passages are the same in every language. A French answer also shows the same passage from
      // the French edition of the plan first (Citation.quote_local, D01_FR), with the original folded beneath it, so a
      // French-speaking pharmacist reads the source in French; the German and English answers have no such edition.
      const quotes = await drawer
        .locator('blockquote[lang="de"]')
        .evaluateAll((els) => els.map((e) => e.textContent ?? ''));
      const local = await drawer.locator('blockquote[lang="fr"]').allInnerTexts();
      const expectedLocal = v.recommended.citations.flatMap((c) => {
        const q = (c as { quote_local?: string }).quote_local;
        return q ? [q] : [];
      });
      expect(local).toEqual(expectedLocal);
      if (lang === 'fr') expect(local.length).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      snapshots.push({ values: [v.status, v.recommended.value, v.pharmacy.value], dates, calcNumbers, rules, sourceIds, quotes });
    }
    expect(snapshots[1]).toEqual(snapshots[0]);
    expect(snapshots[2]).toEqual(snapshots[0]);
  });

  test('11a · no answer: a notice after 30 s, abort and a timeout state after 60 s, no result', async ({ page }) => {
    await page.clock.install();
    await routeEngine(page, () => 'hang');
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66' });
    await submit(page, 'de-CH');
    const area = resultsArea(page);
    await expect(area.getByText(tr('de-CH', 'results.lifecycle.submitting')).first()).toBeVisible();
    await page.clock.fastForward(31_000);
    await expect(area.getByText(tr('de-CH', 'results.lifecycle.slowTitle'))).toBeVisible();
    await page.clock.fastForward(30_000);
    await expect(area.getByText(tr('de-CH', 'results.lifecycle.timeoutTitle'))).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(0);
    await expect(area.getByRole('button', { name: tr('de-CH', 'common.retry') })).toBeVisible();
  });

  test('11b · 503, malformed JSON and a body that is not JSON: an error state, never a result, never server text', async ({
    page,
  }) => {
    const replies = [
      { status: 503, json: { error: { code: 'unavailable', message: 'SECRET-SERVER-TEXT data pack missing', field: null } } },
      { status: 200, json: { decision_id: 'x', today: '2026-12-05', vaccines: 'not a list' } },
      { status: 200, body: '{"decision_id": "x", "vaccines": [' },
    ];
    await routeEngine(page, (_body, i) => replies[i] ?? replies[0]!);
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66' });
    const area = resultsArea(page);

    await submit(page, 'de-CH');
    await expect(area.getByText(tr('de-CH', 'results.notConnectedTitle'))).toBeVisible();
    await expect(page.getByText('SECRET-SERVER-TEXT')).toHaveCount(0);
    await expect(page.getByRole('article')).toHaveCount(0);

    await area.getByRole('button', { name: tr('de-CH', 'common.retry') }).click();
    await expect(area.getByText(tr('de-CH', 'results.lifecycle.malformedTitle'))).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(0);

    await area.getByRole('button', { name: tr('de-CH', 'common.retry') }).click();
    await expect(
      area.getByText(new RegExp(`${escapeRe(tr('de-CH', 'results.lifecycle.malformedTitle'))}|${escapeRe(tr('de-CH', 'results.notConnectedTitle'))}`)),
    ).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(0);
  });

  test('11c · a conclusion without a source passage is marked as not authoritative', async ({ page }) => {
    const decision = recorded('tbe-2008.de.decision.json');
    decision.vaccines[0]!.recommended.citations = [];
    await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'BE', birth: '1979-08-23', vaccines: ['tbe'] });
    await submitAndWait(page, decision);
    const card = resultCard(page, decision.vaccines[0]!.label!);
    await expandRow(card);
    await expect(card.getByText(tr('de-CH', 'results.notAuthoritative'))).toBeVisible();
    await expect(sourcesButton(card, tr('de-CH', 'results.dimension.recommendation'))).toHaveCount(0);
  });

  test('12a · cancel, then assess again: the late first answer never appears', async ({ page }) => {
    const first = recorded('tbe-2008.de.decision.json');
    const second = recorded('zoster-first-dose.de.decision.json');
    const api = await routeEngine(page, (_body, i) => (i === 0 ? { json: first, delayMs: 2500 } : { json: second }));
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66' });
    await submit(page, 'de-CH');
    await expect.poll(() => api.decide.length).toBe(1);
    const area = resultsArea(page);
    await area.getByRole('button', { name: tr('de-CH', 'results.lifecycle.cancel') }).click();
    await expect(area.getByText(tr('de-CH', 'results.lifecycle.cancelledTitle'))).toBeVisible();

    await submitAndWait(page, second);
    await page.waitForTimeout(3000); // longer than the first answer's delay
    // The header shows which engine answer is on screen (its decision id).
    await expect(area.getByText(second.decision_id, { exact: true })).toBeVisible();
    await expect(area.getByText(first.decision_id, { exact: true })).toHaveCount(0);
    // TBE was not requested from the second answer's point of view: its row says "not evaluated", never the 2018 date.
    const tbe = resultCard(page, first.vaccines[0]!.label!);
    await expect(tbe.getByText(tr('de-CH', 'results.notEvaluated'))).toBeVisible();
    await expect(page.locator(`time[datetime="${first.vaccines[0]!.next_due}"]`)).toHaveCount(0);
  });

  test('12b · switching the language while a request runs: only the answer in the new language is shown', async ({ page }) => {
    const de = recorded('zoster-first-dose.de.decision.json');
    const fr = recorded('zoster-first-dose.fr.decision.json');
    de.decision_id = 'd_late_german_answer'; // the engine's id is the same for the same facts in every language
    const api = await routeEngine(page, (body) => (body.language === 'de' ? { json: de, delayMs: 2500 } : { json: fr }));
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66' });
    await submit(page, 'de-CH');
    await expect.poll(() => api.decide.length).toBe(1);
    await switchLanguage(page, 'fr-CH');
    await expect(resultCard(page, fr.vaccines[0]!.label!)).toBeVisible();
    await page.waitForTimeout(3000);
    await expect(resultCard(page, fr.vaccines[0]!.label!)).toBeVisible();
    await expect(resultCard(page, de.vaccines[0]!.label!)).toHaveCount(0);
    await expect(resultsArea(page).getByText(fr.decision_id, { exact: true })).toBeVisible();
    await expect(resultsArea(page).getByText(de.decision_id, { exact: true })).toHaveCount(0);
    await expect(page.locator('#assessment-results [lang="de"]')).toHaveCount(0);
  });

  test('13 · age, canton, a safety answer or a record changed: stale at once, patient information disabled', async ({
    page,
  }) => {
    const decision = recorded('zoster-first-dose.de.decision.json');
    await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66', vaccines: ['herpes_zoster'] });
    await submitAndWait(page, decision);

    const area = resultsArea(page);
    const showPatient = area.getByRole('button', { name: tr('de-CH', 'patientInfo.show') });
    const reassess = area.getByRole('button', { name: tr('de-CH', 'results.actions.reassess') });
    await expect(showPatient).toBeEnabled();

    const changes: [string, () => Promise<void>][] = [
      ['age', () => age(page, 'de-CH').fill('67')],
      ['canton', () => pickCanton(page, 'de-CH', 'BE')],
      ['safety answer', () => answer(page, 'de-CH', 'pregnancy', 'no')],
      [
        'record',
        async () => {
          await historyMode(page, 'de-CH', 'manual');
          await addManualRecord(page, 'de-CH', { category: 'herpes_zoster', precision: 'exact', date: '2026-10-15', name: 'HZ 1' });
        },
      ],
    ];
    for (const [what, change] of changes) {
      await change();
      await expect(area.getByText(tr('de-CH', 'results.lifecycle.staleTitle')), `stale after ${what}`).toBeVisible();
      await expect(area.getByText(tr('de-CH', 'results.validity.stale'))).toBeVisible();
      await expect(showPatient).toBeDisabled();
      await expect(area.getByText(tr('de-CH', 'patientInfo.staleNote'))).toBeVisible();
      await reassess.click();
      await expect(area.getByText(tr('de-CH', 'results.lifecycle.staleTitle'))).toHaveCount(0);
      await expect(showPatient).toBeEnabled();
    }
  });

  test('14 · patient information: matches the result, no brand names, its own language', async ({ page }) => {
    const decision = recorded('zoster-first-dose.de.decision.json');
    const hz = decision.vaccines[0]!;
    const api = await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    await fill(page, { canton: 'ZH', ageYears: '66', vaccines: ['herpes_zoster'] });
    await submitAndWait(page, decision);

    const area = resultsArea(page);
    await area.getByRole('button', { name: tr('de-CH', 'patientInfo.show') }).click();
    const sheet = page.getByTestId('patient-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('lang', 'de-CH');
    await expect(sheet.getByText(tr('de-CH', `vaccines.${hz.vaccine}`), { exact: true })).toBeVisible();
    await expect(sheet.getByText(tr('de-CH', `patientInfo.status.${hz.status}`), { exact: true })).toBeVisible();
    await expect(sheet.getByText(tr('de-CH', 'patientInfo.asOf', { date: longDate('de-CH', decision.today) }))).toBeVisible();
    await expect(area.getByRole('button', { name: tr('de-CH', 'patientInfo.export.pdf') })).toBeDisabled();
    await expect(area.getByRole('button', { name: tr('de-CH', 'patientInfo.export.qr') })).toBeDisabled();

    const check = async (locale: Locale) => {
      const text = await sheet.innerText();
      for (const brand of BRAND_NAMES) expect(text, `${brand} in the patient sheet (${locale})`).not.toContain(brand);
      // Engine sentences are not patient text.
      for (const sentence of [hz.recommended.reason, hz.pharmacy.reason, hz.coverage.today.reason]) expect(text).not.toContain(sentence);
    };
    await check('de-CH');

    // French for the patient; the interface stays German and nothing is assessed again.
    await area.getByRole('group', { name: labelRe('de-CH', 'patientInfo.languageLabel') }).getByText('Français', { exact: true }).click();
    await expect(sheet).toHaveAttribute('lang', 'fr-CH');
    await expect(sheet.getByText(tr('fr-CH', `patientInfo.status.${hz.status}`), { exact: true })).toBeVisible();
    await expect(sheet.getByText(tr('fr-CH', 'patientInfo.asOf', { date: longDate('fr-CH', decision.today) }))).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
    await expect(resultCard(page, hz.label!).getByText(tr('de-CH', `presentation.status.${hz.status}`), { exact: true }).first()).toBeVisible();
    expect(api.decide).toHaveLength(1);
    await check('fr-CH');
  });

  for (const locale of ['de-CH', 'fr-CH'] as const) {
    test(`accessibility (axe) and layout: results with an open row, calculation, conflict and the source drawer (${locale})`, async ({
      page,
    }) => {
      const lang = locale === 'de-CH' ? 'de' : 'fr';
      const decision = recorded('conflict-ti.de.decision.json');
      decision.language = lang;
      await routeEngine(page, () => ({ json: decision }));
      await openForm(page);
      if (locale !== 'de-CH') await switchLanguage(page, locale);
      await fill(page, { canton: 'TI', ageYears: '70', vaccines: ['influenza', 'pneumococcal'], locale });
      await submitAndWait(page, decision, locale);
      const flu = decision.vaccines[0]!;
      const card = resultCard(page, nameOf(locale, flu));
      await expandRow(card);
      await card.getByRole('button', { name: tr(locale, 'results.showCalculation') }).click();
      await noHorizontalScroll(page, `results (${locale})`);
      const axe = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations;
      expect(axe.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);

      await sourcesButton(card, tr(locale, 'results.dimension.pharmacy')).click();
      await expect(drawerFor(page, locale, nameOf(locale, flu))).toBeVisible();
      await noHorizontalScroll(page, `source drawer (${locale})`);
      const axeDrawer = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations;
      expect(axeDrawer.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);
    });
  }

  test('privacy: a full STEP 3 flow leaves nothing in storage, URL, history or the console', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (m) => messages.push(m.text()));
    const decision = recorded('zoster-first-dose.de.decision.json');
    await routeEngine(page, () => ({ json: decision }));
    await openForm(page);
    const historyAtStart = await page.evaluate(() => window.history.length);
    await fill(page, { canton: 'ZH', ageYears: '66', vaccines: ['herpes_zoster'] });
    await submitAndWait(page, decision);
    const card = resultCard(page, decision.vaccines[0]!.label!);
    await expandRow(card);
    await sourcesButton(card, tr('de-CH', 'results.dimension.recommendation')).click();
    await page.keyboard.press('Escape');
    await resultsArea(page).getByRole('button', { name: tr('de-CH', 'patientInfo.show') }).click();

    const state = await page.evaluate(() => ({
      local: Object.keys(window.localStorage),
      session: window.sessionStorage.length,
      url: window.location.search + window.location.hash,
      history: window.history.length,
    }));
    expect(state.local.filter((k) => k !== 'vaxguide.language')).toEqual([]); // only the language preference, if any
    expect(state.session).toBe(0);
    expect(state.url).toBe('');
    expect(state.history).toBe(historyAtStart);
    const patientish = messages.filter((m) => m.includes('ZH') || m.includes('66') || m.includes(decision.decision_id));
    expect(patientish).toEqual([]);
  });
});

