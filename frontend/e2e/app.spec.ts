/// <reference lib="dom" />
/**
 * End-to-end flows for VaxGuide CH (#31). Runs against `vite preview` (see playwright.config.ts), so build first:
 *   npm run build && npm run e2e
 *
 * The backend is never needed: `/api/**` is either answered with the contract examples (contracts/examples/*.json)
 * or refused, so these tests are deterministic. Every visible text is looked up in src/i18n/locales/*.json.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';

// ---------------------------------------------------------------------------------------------------------------
// Fixtures from the repo
// ---------------------------------------------------------------------------------------------------------------

const readJson = <T = any>(relative: string): T => JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8')) as T;

interface ExampleCitation {
  doc_id: string;
  title: string;
  version: string;
  page: number | null;
  section?: string | null;
  quote: string;
  url?: string;
}
interface ExampleVerdict {
  value: string;
  citations: ExampleCitation[];
}
interface ExampleVaccine {
  vaccine: string;
  label?: string;
  recommended: ExampleVerdict;
  pharmacy: ExampleVerdict;
  coverage: { today: ExampleVerdict; from_2027_01_01: ExampleVerdict };
  calculation: { step: string; value: string }[];
}
interface ExampleDecision {
  question: { field: string; text: string; options: { value: string; label: string }[] } | null;
  vaccines: ExampleVaccine[];
}

const DECIDE = readJson<ExampleDecision>('../../contracts/examples/decide.success.json');
const BOOKLET = readJson('../../contracts/examples/booklet.success.json');
const ERROR = readJson('../../contracts/examples/error.json');
const RECORDING = readJson<ExampleDecision>('../src/features/replay/recordings/zh-1971-flu-zoster.de.decision.json');

/** /api/meta has no example file in contracts/; this is the smallest body the contract allows, sources taken from the decide example. */
const META = {
  today: '2026-12-05',
  languages: ['de', 'fr', 'en'],
  sources: [
    ...new Map(
      DECIDE.vaccines
        .flatMap((v) => [v.recommended, v.pharmacy, v.coverage.today, v.coverage.from_2027_01_01])
        .flatMap((verdict) => verdict.citations)
        .map((c) => [c.doc_id, c] as const),
    ).values(),
  ],
};

// ---------------------------------------------------------------------------------------------------------------
// i18n lookups (same JSON the app ships)
// ---------------------------------------------------------------------------------------------------------------

type Locale = 'de-CH' | 'fr-CH' | 'en-CH';
type Messages = { [key: string]: string | Messages };
const MESSAGES: Record<Locale, Messages> = {
  'de-CH': readJson('../src/i18n/locales/de-CH.json'),
  'fr-CH': readJson('../src/i18n/locales/fr-CH.json'),
  'en-CH': readJson('../src/i18n/locales/en-CH.json'),
};

function lookup(locale: Locale, key: string): string | undefined {
  let node: string | Messages | undefined = MESSAGES[locale];
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Translate like i18next: nested keys, `{{var}}` interpolation, `_one/_other` plurals. */
function tr(locale: Locale, key: string, vars: Record<string, string | number> = {}): string {
  let text = lookup(locale, key);
  if (text === undefined && typeof vars.count === 'number') {
    text = lookup(locale, `${key}_${new Intl.PluralRules(locale).select(vars.count)}`) ?? lookup(locale, `${key}_other`);
  }
  if (text === undefined) throw new Error(`Missing i18n key ${locale}:${key} (the e2e test expects the UI to show it)`);
  return text.replace(/{{\s*(\w+)\s*}}/g, (_, name: string) => String(vars[name] ?? ''));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A field label: starts with the translated text (required fields append a marker). */
const labelRe = (locale: Locale, key: string, vars?: Record<string, string | number>) =>
  new RegExp(`^${escapeRe(tr(locale, key, vars))}`);
const exactRe = (text: string) => new RegExp(`^${escapeRe(text)}$`);

const LANGUAGE_BUTTON: Record<Locale, string> = { 'de-CH': 'DE, Deutsch', 'fr-CH': 'FR, Français', 'en-CH': 'EN, English' };

// ---------------------------------------------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------------------------------------------

interface ApiLog {
  decide: Record<string, any>[];
}

/** Answer /api/** with the contract examples and record every /api/decide body. */
async function mockApi(page: Page): Promise<ApiLog> {
  const log: ApiLog = { decide: [] };
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    switch (pathname) {
      case '/api/meta':
        return route.fulfill({ json: META });
      case '/api/decide':
        log.decide.push(route.request().postDataJSON() as Record<string, any>);
        return route.fulfill({ json: DECIDE });
      case '/api/booklet/read':
        return route.fulfill({ json: BOOKLET });
      default:
        return route.fulfill({ status: 404, json: ERROR });
    }
  });
  return log;
}

/** The backend is down: every /api/** request is refused at the network level. */
async function noBackend(page: Page) {
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
}

const h1 = (page: Page, locale: Locale, key: string) => page.getByRole('heading', { level: 1, name: tr(locale, key) });

function nav(page: Page, locale: Locale): Locator {
  return page.getByRole('navigation', { name: tr(locale, 'nav.label') });
}

/** The app lands on the counter screen; its header links to the form ("Formular"). */
async function openForm(page: Page) {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Weitere Ansichten' }).getByRole('button', { name: 'Formular', exact: true }).click();
}

async function goTo(page: Page, locale: Locale, view: 'assessment' | 'sources' | 'about') {
  await nav(page, locale).getByRole('button', { name: tr(locale, `nav.${view}`), exact: true }).click();
}

async function switchLanguage(page: Page, locale: Locale) {
  await page.getByRole('button', { name: LANGUAGE_BUTTON[locale] }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

const canton = (page: Page, locale: Locale) => page.getByLabel(labelRe(locale, 'patient.canton.label'));
const birthDate = (page: Page, locale: Locale) => page.getByLabel(labelRe(locale, 'patient.birthDate.label'));
const age = (page: Page, locale: Locale) => page.getByLabel(labelRe(locale, 'patient.ageYears.label'));
const historyRow = (page: Page, locale: Locale, index: number) =>
  page.getByRole('group', { name: tr(locale, 'history.entry', { index }), exact: true });

async function addDose(page: Page, locale: Locale, vaccine: string, date: string) {
  await page.getByRole('button', { name: tr(locale, 'history.add') }).click();
  const anyEntry = new RegExp(`^${escapeRe(tr(locale, 'history.entry', { index: '#' })).replace('#', '\\d+')}$`);
  const rows = page.getByRole('group', { name: anyEntry });
  const row = historyRow(page, locale, await rows.count());
  await row.getByLabel(labelRe(locale, 'history.vaccine')).selectOption(vaccine);
  await row.getByLabel(labelRe(locale, 'history.date')).fill(date);
}

async function submit(page: Page, locale: Locale) {
  await page.getByRole('button', { name: tr(locale, 'assessment.submit'), exact: true }).click();
}

/** Visible vaccine result cards (each is an <article> labelled by the vaccine name). */
const resultCard = (page: Page, name: string) => page.getByRole('article', { name, exact: true });

async function noHorizontalScroll(page: Page, where: string) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `horizontal scroll on ${where}`).toBeLessThanOrEqual(innerWidth);
}

async function browserState(page: Page) {
  return page.evaluate(() => ({
    localKeys: Object.keys(window.localStorage),
    sessionLength: window.sessionStorage.length,
    search: window.location.search,
    hash: window.location.hash,
    cookie: document.cookie,
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------------------------

test.describe('VaxGuide CH', () => {
  test('the form opens from the counter screen, in German', async ({ page }) => {
    await openForm(page);
    await expect(h1(page, 'de-CH', 'assessment.title')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
    await expect(page.getByRole('button', { name: LANGUAGE_BUTTON['de-CH'] })).toHaveAttribute('aria-pressed', 'true');
    await expect(canton(page, 'de-CH')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('switching DE → FR → EN keeps canton, age and history rows', async ({ page }) => {
    await openForm(page);
    await canton(page, 'de-CH').selectOption('ZH');
    await age(page, 'de-CH').fill('55');
    await addDose(page, 'de-CH', 'influenza', '2025-10-15');
    await addDose(page, 'de-CH', 'tbe', '2020-04-01');

    for (const locale of ['fr-CH', 'en-CH', 'de-CH'] as const) {
      await switchLanguage(page, locale);
      await expect(h1(page, locale, 'assessment.title')).toBeVisible();
      await expect(canton(page, locale)).toHaveValue('ZH');
      await expect(age(page, locale)).toHaveValue('55');
      await expect(historyRow(page, locale, 1).getByLabel(labelRe(locale, 'history.vaccine'))).toHaveValue('influenza');
      await expect(historyRow(page, locale, 1).getByLabel(labelRe(locale, 'history.date'))).toHaveValue('2025-10-15');
      await expect(historyRow(page, locale, 2).getByLabel(labelRe(locale, 'history.vaccine'))).toHaveValue('tbe');
      await expect(historyRow(page, locale, 2).getByLabel(labelRe(locale, 'history.date'))).toHaveValue('2020-04-01');
    }
  });

  test('Sources → About → back keeps the entered values', async ({ page }) => {
    await mockApi(page);
    await openForm(page);
    await canton(page, 'de-CH').selectOption('BE');
    await birthDate(page, 'de-CH').fill('1971-03-14');
    await addDose(page, 'de-CH', 'influenza', '2025-10-15');

    await goTo(page, 'de-CH', 'sources');
    await expect(h1(page, 'de-CH', 'sources.title')).toBeVisible();
    await expect(h1(page, 'de-CH', 'sources.title')).toBeFocused();
    await goTo(page, 'de-CH', 'about');
    await expect(h1(page, 'de-CH', 'about.title')).toBeVisible();
    await goTo(page, 'de-CH', 'assessment');
    await expect(h1(page, 'de-CH', 'assessment.title')).toBeVisible();

    await expect(canton(page, 'de-CH')).toHaveValue('BE');
    await expect(birthDate(page, 'de-CH')).toHaveValue('1971-03-14');
    await expect(historyRow(page, 'de-CH', 1).getByLabel(labelRe('de-CH', 'history.vaccine'))).toHaveValue('influenza');
    expect(new URL(page.url()).hash).toBe('');
  });

  test('validation errors appear on submit and follow the language', async ({ page }) => {
    const api = await mockApi(page);
    await openForm(page);
    await submit(page, 'de-CH');

    await expect(page.getByText(tr('de-CH', 'validation.cantonRequired'))).toBeVisible();
    await expect(page.getByText(tr('de-CH', 'validation.ageOrBirthDate'))).toBeVisible();
    await expect(canton(page, 'de-CH')).toHaveAttribute('aria-invalid', 'true');
    expect(api.decide).toHaveLength(0);

    await switchLanguage(page, 'fr-CH');
    await expect(page.getByText(tr('fr-CH', 'validation.cantonRequired'))).toBeVisible();
    await expect(page.getByText(tr('fr-CH', 'validation.ageOrBirthDate'))).toBeVisible();
    await expect(page.getByText(tr('de-CH', 'validation.cantonRequired'))).toHaveCount(0);

    await age(page, 'fr-CH').fill('121');
    await submit(page, 'fr-CH');
    await expect(page.getByText(tr('fr-CH', 'validation.ageRange'))).toBeVisible();

    await addDose(page, 'fr-CH', 'influenza', '2027-01-02');
    await submit(page, 'fr-CH');
    await expect(historyRow(page, 'fr-CH', 1).getByText(tr('fr-CH', 'validation.dateAfterReference'))).toBeVisible();
    expect(api.decide).toHaveLength(0);
  });

  test('shows the engine verdicts with sources, calculation and the decisive question; answering re-asks the engine', async ({
    page,
  }) => {
    const api = await mockApi(page);
    await openForm(page);
    await canton(page, 'de-CH').selectOption('ZH');
    await birthDate(page, 'de-CH').fill('1971-03-14');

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

    // Every vaccine shows recommendation, pharmacy and coverage (today + from 1.1.2027), each with its value.
    for (const vaccine of DECIDE.vaccines) {
      const card = resultCard(page, vaccine.label ?? vaccine.vaccine);
      await expect(card).toBeVisible();
      const verdicts: [string, ExampleVerdict][] = [
        ['results.recommended', vaccine.recommended],
        ['results.pharmacy', vaccine.pharmacy],
        ['results.coverageToday', vaccine.coverage.today],
        ['results.coverage2027', vaccine.coverage.from_2027_01_01],
      ];
      for (const [labelKey, verdict] of verdicts) {
        await expect(card.getByText(tr('de-CH', labelKey), { exact: true })).toBeVisible();
        await expect(card.getByText(tr('de-CH', `verdictValue.${verdict.value}`), { exact: true }).first()).toBeVisible();
      }
    }

    // Citations expand and show document, quote and a safe external link.
    const flu = DECIDE.vaccines.find((v) => v.recommended.citations.length > 0)!;
    const fluCard = resultCard(page, flu.label ?? flu.vaccine);
    const citation = flu.recommended.citations[0]!;
    const showSources = fluCard
      .getByRole('button', { name: tr('de-CH', 'results.showSources', { count: flu.recommended.citations.length }) })
      .first();
    await expect(showSources).toHaveAttribute('aria-expanded', 'false');
    await showSources.click();
    await expect(fluCard.getByRole('button', { name: tr('de-CH', 'results.hideSources') }).first()).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(fluCard.getByText(citation.quote, { exact: false }).first()).toBeVisible();
    if (citation.url) {
      const link = fluCard.getByRole('link', { name: new RegExp(`^${escapeRe(tr('de-CH', 'citation.open'))}`) }).first();
      await expect(link).toHaveAttribute('href', citation.url);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    }

    // The calculation expands.
    const showCalc = fluCard.getByRole('button', { name: tr('de-CH', 'results.showCalculation') });
    await showCalc.click();
    await expect(fluCard.getByRole('button', { name: tr('de-CH', 'results.hideCalculation') })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(fluCard.getByText(flu.calculation[0]!.step, { exact: false })).toBeVisible();

    // The one decisive question is shown with its options.
    const question = DECIDE.question!;
    const prompt = page.getByRole('region', { name: tr('de-CH', 'question.title') });
    await expect(prompt).toBeVisible();
    await expect(prompt.getByText(question.text)).toBeVisible();
    for (const option of question.options) {
      await expect(prompt.getByRole('button', { name: option.label, exact: true })).toBeVisible();
    }

    // Answering sends the same facts again, now with the answered field.
    const answer = question.options[0]!;
    const secondDecide = page.waitForRequest((r) => r.url().endsWith('/api/decide') && r.method() === 'POST');
    await prompt.getByRole('button', { name: answer.label, exact: true }).click();
    await secondDecide;
    expect(api.decide).toHaveLength(2);
    const second = api.decide[1]!;
    expect(second.patient[question.field]).toBe(answer.value);
    expect(second.patient.canton).toBe('ZH');
    expect(second.patient.birth_date).toBe('1971-03-14');
  });

  test('without a backend: says it is not reachable and offers the recorded demo, clearly labelled', async ({ page }) => {
    await noBackend(page);
    await openForm(page);
    await canton(page, 'de-CH').selectOption('ZH');
    await age(page, 'de-CH').fill('55');
    await submit(page, 'de-CH');

    await expect(page.getByText(tr('de-CH', 'results.notConnectedTitle'))).toBeVisible();
    // The entered values are kept.
    await expect(age(page, 'de-CH')).toHaveValue('55');

    await page.getByRole('button', { name: tr('de-CH', 'replay.show') }).click();
    await expect(page.getByText(tr('de-CH', 'replay.badge'), { exact: true }).first()).toBeVisible();
    const recorded = RECORDING.vaccines[0]!;
    await expect(resultCard(page, recorded.label ?? recorded.vaccine)).toBeVisible();
  });

  test('Clear assessment asks first: Cancel keeps everything, Delete empties the form', async ({ page }) => {
    await openForm(page);
    await canton(page, 'de-CH').selectOption('ZH');
    await age(page, 'de-CH').fill('55');
    await addDose(page, 'de-CH', 'influenza', '2025-10-15');

    const clear = page.getByRole('button', { name: tr('de-CH', 'assessment.clear'), exact: true });
    const dialog = page.getByRole('dialog', { name: tr('de-CH', 'assessment.clearDialog.title') });

    await clear.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(tr('de-CH', 'assessment.clearDialog.body'));
    await dialog.getByRole('button', { name: tr('de-CH', 'assessment.clearDialog.cancel'), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(clear).toBeFocused();
    await expect(age(page, 'de-CH')).toHaveValue('55');
    await expect(historyRow(page, 'de-CH', 1)).toBeVisible();

    // Esc also cancels.
    await clear.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(age(page, 'de-CH')).toHaveValue('55');

    await clear.click();
    await dialog.getByRole('button', { name: tr('de-CH', 'assessment.clearDialog.confirm'), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(canton(page, 'de-CH')).toHaveValue('');
    await expect(age(page, 'de-CH')).toHaveValue('');
    await expect(historyRow(page, 'de-CH', 1)).toHaveCount(0);
    await expect(page.getByText(tr('de-CH', 'assessment.cleared'))).toBeVisible();
  });

  test('privacy: after a full flow only the language is stored, the URL stays bare, no request leaves localhost', async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on('request', (r: Request) => requests.push(r.url()));
    await page.context().clearCookies();
    await mockApi(page);

    await openForm(page);
    // A new tab already holds about:blank + this page; the app itself must not add history entries.
    const historyAtStart = await page.evaluate(() => window.history.length);
    await canton(page, 'de-CH').selectOption('ZH');
    await birthDate(page, 'de-CH').fill('1971-03-14');
    await addDose(page, 'de-CH', 'influenza', '2025-10-15');
    await submit(page, 'de-CH');
    const prompt = page.getByRole('region', { name: tr('de-CH', 'question.title') });
    await prompt.getByRole('button', { name: DECIDE.question!.options[0]!.label, exact: true }).click();
    await switchLanguage(page, 'fr-CH');
    await goTo(page, 'fr-CH', 'sources');
    await goTo(page, 'fr-CH', 'about');
    await goTo(page, 'fr-CH', 'assessment');
    await page.getByRole('button', { name: tr('fr-CH', 'assessment.clear'), exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: tr('fr-CH', 'assessment.clearDialog.confirm'), exact: true })
      .click();

    const state = await browserState(page);
    expect(state.localKeys).toEqual(['vaxguide.language']);
    expect(await page.evaluate(() => window.localStorage.getItem('vaxguide.language'))).toBe('fr-CH');
    expect(state.sessionLength).toBe(0);
    expect(state.search).toBe('');
    expect(state.hash).toBe('');
    expect(state.cookie).toBe('');
    expect(await page.evaluate(() => window.history.length)).toBe(historyAtStart);
    expect(new URL(page.url()).pathname).toBe('/');

    const external = requests.filter((url) => {
      const { protocol, hostname } = new URL(url);
      if (protocol === 'data:' || protocol === 'blob:') return false;
      return hostname !== 'localhost' && hostname !== '127.0.0.1';
    });
    expect(external).toEqual([]);
  });

  test('no horizontal scrolling on any view', async ({ page }) => {
    await mockApi(page);
    await openForm(page);
    await noHorizontalScroll(page, 'assessment (empty)');

    await canton(page, 'de-CH').selectOption('ZH');
    await birthDate(page, 'de-CH').fill('1971-03-14');
    await addDose(page, 'de-CH', 'influenza', '2025-10-15');
    await submit(page, 'de-CH');
    const card = resultCard(page, DECIDE.vaccines[0]!.label ?? DECIDE.vaccines[0]!.vaccine);
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: tr('de-CH', 'results.showCalculation') }).click();
    await noHorizontalScroll(page, 'assessment (results)');

    for (const locale of ['fr-CH', 'en-CH'] as const) {
      await switchLanguage(page, locale);
      await noHorizontalScroll(page, `assessment (results, ${locale})`);
    }

    await goTo(page, 'en-CH', 'sources');
    await expect(h1(page, 'en-CH', 'sources.title')).toBeVisible();
    await noHorizontalScroll(page, 'sources');
    await goTo(page, 'en-CH', 'about');
    await expect(h1(page, 'en-CH', 'about.title')).toBeVisible();
    await noHorizontalScroll(page, 'about');

    await goTo(page, 'en-CH', 'assessment');
    await page.getByRole('button', { name: tr('en-CH', 'assessment.clear'), exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await noHorizontalScroll(page, 'clear dialog');
  });

  test('keyboard: Tab reaches the skip link first, it is visible and moves focus to the content', async ({ page }) => {
    await page.goto('/');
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
    expect(new URL(page.url()).hash).toBe('');

    // The next Tab goes into the content, not back to the header.
    await page.keyboard.press('Tab');
    const inMain = await page.evaluate(() => document.getElementById('main')?.contains(document.activeElement) ?? false);
    expect(inMain).toBe(true);
  });
});
